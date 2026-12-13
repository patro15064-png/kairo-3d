import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadModules, closeHarness } from './harness.mjs';

const { '/src/worker.ts': workerModule } = await loadModules(['/src/worker.ts']);

const worker = workerModule.default;
const ORIGIN = 'https://kairo.test';
const EXTRACT = `${ORIGIN}/api/extract`;

after(closeHarness);

// Every test gets its own caller IP so the per-isolate rate limiter cannot leak between them.
let ipCounter = 0;
const nextIp = () => `10.9.${Math.floor(ipCounter / 250)}.${(ipCounter += 1) % 250}`;

function makeEnv(aiRun) {
  return {
    ASSETS: {
      fetch: async (request) => new Response(`asset:${new URL(request.url).pathname}`, { status: 200 }),
    },
    AI: { run: aiRun },
  };
}

function extractRequest({ method = 'POST', body, headers = {}, ip = nextIp() } = {}) {
  const hasBody = method !== 'GET' && method !== 'OPTIONS';
  return new Request(EXTRACT, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': ip,
      ...(hasBody ? {} : { 'Content-Length': '0' }),
      ...headers,
    },
    ...(hasBody ? { body: body ?? JSON.stringify({ messages: [{ role: 'user', content: 'a -> b' }] }) } : {}),
  });
}

const graphReply = {
  response: '{"name":"Flow","nodes":[{"id":"a","label":"A"},{"id":"b","label":"B"}],"edges":[]}',
};

test('hosted extraction returns the model text with no API key', async () => {
  let seen = null;
  const env = makeEnv(async (model, input) => {
    seen = { model, input };
    return graphReply;
  });

  const res = await worker.fetch(extractRequest(), env);
  assert.equal(res.status, 200);

  const payload = await res.json();
  assert.equal(payload.text, graphReply.response);
  assert.match(payload.model, /qwen/i);
  // The visitor supplied no Authorization header at all.
  assert.equal(seen.input.messages[0].content, 'a -> b');
});

test('the OpenAI chat-completion shape is read, not just the classic response field', async () => {
  // Workers AI chat models answer with choices[0].message.content. Reading only `response`
  // made every real extraction look empty and return 502.
  const env = makeEnv(async () => ({
    id: 'chatcmpl-test',
    object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: graphReply.response } }],
  }));

  const res = await worker.fetch(extractRequest(), env);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).text, graphReply.response);
});

test('a broken hosted model is a 502 rather than a crash', async () => {
  const empty = await worker.fetch(extractRequest(), makeEnv(async () => ({ response: '' })));
  assert.equal(empty.status, 502);

  const thrown = await worker.fetch(
    extractRequest(),
    makeEnv(async () => {
      throw new Error('neuron quota exhausted');
    })
  );
  assert.equal(thrown.status, 502);
});

test('cross-origin callers cannot farm the hosted model', async () => {
  let called = false;
  const env = makeEnv(async () => {
    called = true;
    return graphReply;
  });

  const res = await worker.fetch(extractRequest({ headers: { Origin: 'https://evil.example' } }), env);
  assert.equal(res.status, 403);
  assert.equal(called, false);
});

test('only POST is accepted, and the browser preflight is answered', async () => {
  const get = await worker.fetch(extractRequest({ method: 'GET' }), makeEnv(async () => graphReply));
  assert.equal(get.status, 405);

  const options = await worker.fetch(extractRequest({ method: 'OPTIONS' }), makeEnv(async () => graphReply));
  assert.equal(options.status, 204);
  assert.equal(options.headers.get('Access-Control-Allow-Origin'), ORIGIN);
});

test('malformed or oversized payloads never reach the model', async () => {
  let called = false;
  const env = makeEnv(async () => {
    called = true;
    return graphReply;
  });

  const noMessages = await worker.fetch(extractRequest({ body: '{"messages":"nope"}' }), env);
  assert.equal(noMessages.status, 400);

  const badRole = await worker.fetch(
    extractRequest({ body: JSON.stringify({ messages: [{ role: 'root', content: 'x' }] }) }),
    env
  );
  assert.equal(badRole.status, 400);

  const tooBig = await worker.fetch(
    extractRequest({ body: JSON.stringify({ messages: [{ role: 'user', content: 'x'.repeat(20000) }] }) }),
    env
  );
  assert.equal(tooBig.status, 413);

  assert.equal(called, false);
});

test('one caller is rate limited before draining the neuron allowance', async () => {
  const ip = '10.77.77.77';
  const env = makeEnv(async () => graphReply);

  const statuses = [];
  for (let i = 0; i < 11; i += 1) {
    const res = await worker.fetch(extractRequest({ ip }), env);
    statuses.push(res.status);
  }

  assert.deepEqual(statuses.slice(0, 10), Array(10).fill(200));
  assert.equal(statuses[10], 429);
});

test('unrelated paths still fall through to the static assets', async () => {
  const res = await worker.fetch(new Request(`${ORIGIN}/main_page`), makeEnv(async () => graphReply));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'asset:/main_page');
});
