import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadModules, closeHarness } from './harness.mjs';

const { '/src/worker.ts': workerModule } = await loadModules(['/src/worker.ts']);

const worker = workerModule.default;
const ORIGIN = 'https://kairo.test';
const RELAY = `${ORIGIN}/api/adaption`;
const UPSTREAM = 'https://api.prod.adaptionlabs.ai/api/v1/responses';

// The relay forwards to a paid upstream, so globalThis.fetch is replaced once, for the whole
// file: no test can reach the network even by accident. A test that forgets to set a responder
// fails loudly instead of quietly calling api.prod.adaptionlabs.ai.
const realFetch = globalThis.fetch;
let upstreamCalls = [];
let respond = () => {
  throw new Error('unexpected upstream call — the relay should have been rejected first');
};

globalThis.fetch = async (url, init) => {
  upstreamCalls.push({ url, init });
  return respond(url, init);
};

function resetUpstream(next = null) {
  upstreamCalls = [];
  respond =
    next ??
    (() => {
      throw new Error('unexpected upstream call — the relay should have been rejected first');
    });
}

const jsonOk = () => new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } });

after(async () => {
  globalThis.fetch = realFetch;
  await closeHarness();
});

function assetsEnv() {
  return {
    ASSETS: {
      fetch: async (request) =>
        new Response(`asset:${new URL(request.url).pathname}`, { status: 200 }),
    },
  };
}

function relayRequest({ method = 'POST', body = '{"model":"kairo"}', headers = {}, ip = '10.0.0.1' } = {}) {
  const hasBody = method !== 'GET' && method !== 'OPTIONS';
  return new Request(RELAY, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': ip,
      ...(hasBody ? {} : { 'Content-Length': '0' }),
      ...headers,
    },
    body: hasBody ? body : undefined,
  });
}

test('OPTIONS preflight is answered locally with same-origin CORS', async () => {
  resetUpstream();
  const res = await worker.fetch(relayRequest({ method: 'OPTIONS' }), assetsEnv());
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.equal(res.headers.get('Access-Control-Allow-Methods'), 'POST, OPTIONS');
});

test('non-POST relay calls are rejected', async () => {
  resetUpstream();
  const res = await worker.fetch(relayRequest({ method: 'GET' }), assetsEnv());
  assert.equal(res.status, 405);
  assert.deepEqual(await res.json(), { error: 'Method Not Allowed' });
});

test('a relay call without a bearer token is rejected', async () => {
  resetUpstream();
  const res = await worker.fetch(relayRequest(), assetsEnv());
  assert.equal(res.status, 401);
  assert.equal(upstreamCalls.length, 0, 'rejected call still reached upstream');
});

test('another site cannot use the worker as a free proxy', async () => {
  resetUpstream();
  const res = await worker.fetch(
    relayRequest({ headers: { Authorization: 'Bearer sk-test', Origin: 'https://evil.example' } }),
    assetsEnv()
  );
  assert.equal(res.status, 403);
  assert.equal(upstreamCalls.length, 0);
});

test('a same-origin call is forwarded to Adaption with the caller token', async () => {
  resetUpstream(jsonOk);
  const res = await worker.fetch(
    relayRequest({ headers: { Authorization: 'Bearer sk-test', Origin: ORIGIN } }),
    assetsEnv()
  );

  assert.equal(res.status, 200);
  assert.equal(await res.text(), '{"ok":true}');
  assert.equal(upstreamCalls.length, 1);
  assert.equal(upstreamCalls[0].url, UPSTREAM);
  assert.equal(upstreamCalls[0].init.headers.Authorization, 'Bearer sk-test');
  assert.equal(upstreamCalls[0].init.body, '{"model":"kairo"}');
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
});

test('an upstream error status is passed through, not swallowed', async () => {
  resetUpstream(async () => new Response('{"error":"bad"}', { status: 429 }));
  const res = await worker.fetch(
    relayRequest({ headers: { Authorization: 'Bearer sk-test', Origin: ORIGIN } }),
    assetsEnv()
  );
  assert.equal(res.status, 429);
});

test('a body over 128 KB is refused before it reaches upstream', async () => {
  resetUpstream();
  const res = await worker.fetch(
    relayRequest({
      body: 'x'.repeat(130 * 1024),
      headers: { Authorization: 'Bearer sk-test', Origin: ORIGIN },
      ip: '10.0.0.9',
    }),
    assetsEnv()
  );
  assert.equal(res.status, 413);
  assert.equal(upstreamCalls.length, 0);
});

test('the relay is rate limited per caller', async () => {
  resetUpstream();
  const ip = '10.0.0.42';
  const headers = { Authorization: 'Bearer sk-test', Origin: ORIGIN };

  for (let i = 0; i < 30; i++) {
    const res = await worker.fetch(
      relayRequest({ body: 'x'.repeat(130 * 1024), headers, ip }),
      assetsEnv()
    );
    assert.equal(res.status, 413, `request ${i + 1} should still be rate-limit eligible`);
  }

  const limited = await worker.fetch(relayRequest({ headers, ip }), assetsEnv());
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Retry-After'), '60');
  assert.deepEqual(await limited.json(), { error: 'Too many relay requests. Retry shortly.' });
  assert.equal(upstreamCalls.length, 0);
});

test('a different caller keeps its own rate-limit budget', async () => {
  resetUpstream(jsonOk);
  const res = await worker.fetch(
    relayRequest({
      headers: { Authorization: 'Bearer sk-test', Origin: ORIGIN },
      ip: '10.0.0.43',
    }),
    assetsEnv()
  );
  assert.equal(res.status, 200);
  assert.equal(upstreamCalls.length, 1);
});

test('non-relay paths are served from static assets', async () => {
  resetUpstream();
  const res = await worker.fetch(new Request(`${ORIGIN}/main_page`), assetsEnv());
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'asset:/main_page');
});
