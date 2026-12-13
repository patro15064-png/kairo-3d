import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadModules, closeHarness } from './harness.mjs';

const { '/src/engine/byokRouter.ts': router } = await loadModules(['/src/engine/byokRouter.ts']);

const realFetch = globalThis.fetch;
let respond = () => {
  throw new Error('unexpected fetch — every test must stub the provider');
};
let calls = [];

globalThis.fetch = async (url, init) => {
  calls.push({
    url: String(url),
    body: init?.body ? JSON.parse(init.body) : null,
  });
  return respond(url, init);
};

// configureTrainedModel mutates module state, so every test starts from the defaults.
function resetProvider(next) {
  calls = [];
  respond = next;
  router.configureTrainedModel({});
}

after(async () => {
  globalThis.fetch = realFetch;
  await closeHarness();
});

const chatPayload = (content) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

const GRAPH = JSON.stringify({
  name: 'Graph',
  nodes: [
    { id: 'client', label: 'Client', type: 'Client' },
    { id: 'api', label: 'API Gateway', type: 'Gateway' },
  ],
  edges: [{ from: 'client', to: 'api', protocol: 'HTTPS' }],
});

const extract = (provider = 'Hugging Face', apiKey = 'hf_test_key') =>
  router.extractArchitectureWithByok({
    tab: 'paste',
    codeText: 'Client -> API Gateway -> Postgres',
    githubUrl: '',
    provider,
    apiKey,
  });

// --- the trained model has to be addressable at all --------------------------------------

test('by default the trained model is requested from the HF router', async () => {
  resetProvider(async () => chatPayload(GRAPH));

  const result = await extract();

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://router.huggingface.co/v1/chat/completions');
  assert.equal(calls[0].body.model, 'WhitePoison/kairo-graph-v1-merged');
  assert.equal(result.usedFallback, false);
  assert.equal(result.degraded, false);
  assert.match(result.notice, /trained Kairo model/);
});

test('a configured endpoint serves the trained model with no rebuild', async () => {
  resetProvider(async () => chatPayload(GRAPH));
  const endpoint = 'https://kairo-ft.endpoints.huggingface.cloud/v1/chat/completions';
  const applied = router.configureTrainedModel({ endpointUrl: endpoint });
  assert.equal(applied.endpointUrl, endpoint);

  const result = await extract();

  assert.equal(calls[0].url, endpoint);
  assert.equal(calls[0].body.model, 'WhitePoison/kairo-graph-v1-merged');
  assert.equal(result.degraded, false);
  assert.equal(result.usedFallback, false);
});

test('a custom endpoint never gets the Qwen retry meant for the shared router', async () => {
  resetProvider(async () => new Response('{"error":"not loaded"}', { status: 404 }));
  router.configureTrainedModel({ endpointUrl: 'http://127.0.0.1:8000/v1/chat/completions' });

  const result = await extract();

  assert.equal(calls.length, 1, 'the warm fallback belongs to the HF router, not the caller server');
  assert.equal(result.usedFallback, true);
  assert.match(result.notice, /HTTP 404/);
});

test('a non-http endpoint is refused and the default router kept', () => {
  const applied = router.configureTrainedModel({ endpointUrl: 'javascript:alert(1)' });
  assert.equal(applied.endpointUrl, 'https://router.huggingface.co/v1/chat/completions');
});

test('a self-hosted endpoint gets a timeout long enough for CPU generation', () => {
  // A quantized 9B on CPU emits roughly 6 tokens/second, so a ~480-token graph needs ~80s.
  // The 22s default aborted every local call and silently degraded to the offline parser.
  assert.ok(
    router.CUSTOM_ENDPOINT_TIMEOUT_MS >= 180000,
    `custom-endpoint timeout is ${router.CUSTOM_ENDPOINT_TIMEOUT_MS}ms, too short for local inference`
  );
});

test('an unreachable trained model degrades to Qwen and is flagged, never scored as a pass', async () => {
  resetProvider(async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.model === 'Qwen/Qwen3.5-9B') return chatPayload(GRAPH);
    return new Response('{}', { status: 401 });
  });

  const result = await extract();

  assert.equal(calls.length, 2, 'primary trained-model call plus one warm fallback attempt');
  assert.equal(result.usedFallback, false, 'a model did answer');
  assert.equal(result.degraded, true, 'but not the trained one, so the toast must not be a success');
  assert.match(result.notice, /Qwen3\.5-9B/);
  assert.match(result.notice, /trained model unavailable/);
});

// --- every offered provider must name a model that still exists ---------------------------

test('Groq asks for the replacement model, not the retired llama-3.3', async () => {
  resetProvider(async () => chatPayload(GRAPH));

  await extract('Groq', 'gsk_test');

  assert.equal(calls[0].body.model, 'openai/gpt-oss-120b');
  assert.doesNotMatch(calls[0].body.model, /llama-3\.3/);
});

test('OpenRouter asks for a model that exists, not the removed :free id', async () => {
  resetProvider(async () => chatPayload(GRAPH));

  await extract('OpenRouter', 'sk-or-test');

  assert.equal(calls[0].body.model, 'qwen/qwen3.5-9b');
  assert.doesNotMatch(calls[0].body.model, /:free$/);
});

test('a custom Hugging Face endpoint works without an API key', async () => {
  resetProvider(async () => chatPayload(GRAPH));
  router.configureTrainedModel({
    modelId: 'kairo-graph-v1',
    endpointUrl: 'http://127.0.0.1:8080/v1/chat/completions',
  });

  const result = await extract('Hugging Face', '');

  assert.equal(calls[0].url, 'http://127.0.0.1:8080/v1/chat/completions');
  assert.equal(calls[0].body.model, 'kairo-graph-v1');
  assert.equal(result.usedFallback, false);
  assert.equal(result.degraded, false);
});

test('Local Ollama routes to the local llama-server trained model on 8080 when reachable', async () => {
  resetProvider(async (url) => {
    if (String(url) === 'http://127.0.0.1:8080/v1/chat/completions') {
      return chatPayload(GRAPH);
    }
    return new Response('{}', { status: 404 });
  });

  const result = await extract('Local Ollama', '');

  assert.equal(calls[0].url, 'http://127.0.0.1:8080/v1/chat/completions');
  assert.equal(calls[0].body.model, 'kairo-graph-v1');
  assert.equal(result.usedFallback, false);
  assert.match(result.notice, /kairo-graph-v1/);
});
