import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { loadModules, closeHarness } from './harness.mjs';

// The other router suites stub globalThis.fetch. This one deliberately does not: it starts a
// real HTTP server that speaks the OpenAI chat-completions shape, so it proves the trained-model
// endpoint override works over an actual socket — the same way llama-server or an HF Inference
// Endpoint would answer — rather than only against a mocked Response object.
const { '/src/engine/byokRouter.ts': router } = await loadModules(['/src/engine/byokRouter.ts']);

const GRAPH = {
  name: 'Payment Checkout',
  bottleneckHint: 'Bank API call has no timeout.',
  nodes: [
    { id: 'payment_svc', label: 'Payment Service', type: 'Microservice', glass: 'SoftCoral', icon: 'card', protocol: 'gRPC', baseLatency: 18 },
    { id: 'bank_api', label: 'Bank API', type: 'External API', glass: 'SoftButter', icon: 'bank', protocol: 'HTTPS', baseLatency: 150 },
  ],
  edges: [{ from: 'payment_svc', to: 'bank_api', protocol: 'HTTPS' }],
};

let server;
let port;
let requests = [];
let reply = () => ({ status: 200, body: { choices: [{ message: { content: JSON.stringify(GRAPH) } }] } });

before(async () => {
  server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      requests.push({
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        body: raw ? JSON.parse(raw) : null,
      });
      const { status, body } = reply();
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
});

after(async () => {
  router.configureTrainedModel({});
  await new Promise((resolve) => server.close(resolve));
  await closeHarness();
});

function reset(nextReply) {
  requests = [];
  reply = nextReply;
  router.configureTrainedModel({
    modelId: 'kairo-graph-v1',
    endpointUrl: `http://127.0.0.1:${port}/v1/chat/completions`,
  });
}

const extract = () =>
  router.extractArchitectureWithByok({
    tab: 'paste',
    codeText: 'PaymentError at chargeCard (payment.ts:88) -> Bank API',
    githubUrl: '',
    provider: 'Hugging Face',
    apiKey: 'hf_local_test_token',
  });

test('a real local OpenAI-compatible server serves the trained model end to end', async () => {
  reset(() => ({ status: 200, body: { choices: [{ message: { content: JSON.stringify(GRAPH) } }] } }));

  const result = await extract();

  // the request genuinely crossed a socket
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].url, '/v1/chat/completions');
  assert.equal(requests[0].body.model, 'kairo-graph-v1');
  assert.equal(requests[0].auth, 'Bearer hf_local_test_token');
  assert.equal(requests[0].body.messages[0].role, 'system');

  // and the answer became a real graph rather than a fallback
  assert.equal(result.usedFallback, false);
  assert.equal(result.degraded, false);
  assert.match(result.notice, /trained Kairo model \(kairo-graph-v1\)/);
  assert.equal(result.graph.nodes.length, 2);
  assert.equal(result.graph.edges.length, 1);
  assert.deepEqual(
    result.graph.nodes.map((n) => n.id).sort(),
    ['bank_api', 'payment_svc']
  );
});

test('the source digest reaches the local server inside the untrusted block', async () => {
  reset(() => ({ status: 200, body: { choices: [{ message: { content: JSON.stringify(GRAPH) } }] } }));

  await extract();

  const userMessage = requests[0].body.messages.find((m) => m.role === 'user').content;
  assert.match(userMessage, /<untrusted_source_code>/);
  assert.match(userMessage, /chargeCard/);
});

test('a local server that returns 404 yields one call, then the offline parser', async () => {
  reset(() => ({ status: 404, body: { error: 'model not loaded' } }));

  const result = await extract();

  assert.equal(requests.length, 1, 'a custom endpoint must not receive the shared-router Qwen retry');
  assert.equal(result.usedFallback, true);
  assert.match(result.notice, /HTTP 404/);
  assert.ok(result.graph.nodes.length > 0, 'the offline parser still produced a graph');
});

test('a local server returning a 200 with unusable text still degrades cleanly', async () => {
  reset(() => ({ status: 200, body: { choices: [{ message: { content: 'not json at all' } }] } }));

  const result = await extract();

  assert.equal(requests.length, 1);
  assert.equal(result.usedFallback, true);
  assert.ok(result.graph.nodes.length > 0);
});
