import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadModules, closeHarness } from './harness.mjs';
import { scoreGraph } from './fixtures.mjs';

const { '/src/engine/byokRouter.ts': router } = await loadModules(['/src/engine/byokRouter.ts']);

const realFetch = globalThis.fetch;
let respond = () => {
  throw new Error('unexpected fetch — every test must stub the provider');
};
let calls = [];

globalThis.fetch = async (url, init) => {
  calls.push({ url, init });
  return respond(url, init);
};

function resetProvider(next) {
  calls = [];
  respond = next;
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

const extraction = (apiKey = 'hf_test_key') =>
  router.extractArchitectureWithByok({
    tab: 'paste',
    codeText: 'Client -> API Gateway -> Postgres',
    githubUrl: '',
    provider: 'Hugging Face',
    apiKey,
  });

// --- scorer -------------------------------------------------------------------------------

const EXPECTATION = {
  id: 'synthetic',
  expectNodes: ['client', 'api'],
  expectEdges: [['client', 'api']],
  minNodes: 2,
  maxNodes: 2,
  minEdges: 1,
  forbidden: ['hunter2'],
};

const perfectGraph = {
  nodes: [
    { id: 'client', label: 'Client', type: 'Client' },
    { id: 'api', label: 'API', type: 'Gateway' },
  ],
  edges: [{ from: 'client', to: 'api', protocol: 'HTTPS' }],
};

test('scorer gives a fully correct graph full marks', () => {
  const result = scoreGraph(perfectGraph, EXPECTATION);
  assert.equal(result.score, 1);
  assert.deepEqual(result.misses, []);
});

test('scorer penalises a missing edge more than a missing node', () => {
  const noEdge = scoreGraph({ ...perfectGraph, edges: [] }, EXPECTATION);
  assert.ok(noEdge.score < 1);
  assert.ok(noEdge.misses.includes('edge:client->api'));

  const noNode = scoreGraph(
    { nodes: [perfectGraph.nodes[0]], edges: [] },
    { ...EXPECTATION, maxNodes: 2, minEdges: 0 }
  );
  assert.ok(noNode.misses.includes('node:api'));
});

test('scorer treats a leaked secret as a hard penalty', () => {
  const leaking = {
    nodes: [...perfectGraph.nodes, { id: 'db', label: 'db hunter2', type: 'Database' }],
    edges: perfectGraph.edges,
  };
  const result = scoreGraph(leaking, EXPECTATION);
  assert.ok(result.misses.some((m) => m.startsWith('leak:')));
  assert.ok(result.score < 1);
});

test('scorer reports an empty graph as zero instead of throwing', () => {
  const result = scoreGraph({}, EXPECTATION);
  assert.equal(result.score, 0);
  assert.ok(result.misses.length >= 3);
});

// --- provider routing the eval depends on -------------------------------------------------

test('a model reply is parsed into a graph and reported as the trained model', async () => {
  resetProvider(async () =>
    chatPayload(
      JSON.stringify({
        name: 'Model Graph',
        nodes: [
          { id: 'client', label: 'Client', type: 'Client' },
          { id: 'api', label: 'API Gateway', type: 'Gateway' },
          { id: 'db', label: 'Postgres', type: 'Database' },
        ],
        edges: [
          { from: 'client', to: 'api', protocol: 'HTTPS' },
          { from: 'api', to: 'db', protocol: 'SQL' },
        ],
      })
    )
  );

  const result = await extraction();
  assert.equal(result.usedFallback, false);
  assert.match(result.notice, /trained Kairo model/);
  assert.equal(result.graph.nodes.length, 3);
  assert.equal(result.graph.edges.length, 2);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /router\.huggingface\.co/);
});

test('an unreachable trained model is reported as a fallback, never as a pass', async () => {
  // The published repo currently answers 401, and the warm fallback is rejected too.
  resetProvider(async () => new Response('{}', { status: 401 }));

  const result = await extraction();
  assert.equal(result.usedFallback, true, 'a fallback result must not be scored as a model pass');
  assert.match(result.notice, /fell back to 0-token offline parser/);
  assert.ok(result.graph.nodes.length >= 2, 'the offline parser should still produce a graph');
  assert.equal(calls.length, 2, 'primary call plus one fallback-model attempt');
});

test('a reply that is not valid JSON also falls back', async () => {
  resetProvider(async () => chatPayload('I cannot help with that.'));
  const result = await extraction();
  assert.equal(result.usedFallback, true);
});

test('a missing key is refused before any request is made', async () => {
  resetProvider(async () => chatPayload('{}'));
  await assert.rejects(() => extraction('   '), /Missing API Key/);
  assert.equal(calls.length, 0);
});
