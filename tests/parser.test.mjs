import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadModules, closeHarness } from './harness.mjs';
import { EVAL_CASES } from './fixtures.mjs';

const { '/src/engine/localCodeParser.ts': parser } = await loadModules([
  '/src/engine/localCodeParser.ts',
]);
after(closeHarness);

const { parseInputOffline } = parser;
const byId = (id) => EVAL_CASES.find((c) => c.id === id);
const ids = (graph) => graph.nodes.map((n) => n.id);
const hasEdge = (graph, from, to) => graph.edges.some((e) => e.from === from && e.to === to);

test('every fixture parses into a usable graph', () => {
  for (const c of EVAL_CASES) {
    const graph = parseInputOffline(c.input);
    assert.ok(graph.nodes.length >= 2, `${c.id} produced ${graph.nodes.length} nodes`);
    assert.ok(graph.edges.length >= 1, `${c.id} produced no edges`);
    assert.equal(typeof graph.name, 'string');
    assert.ok(graph.name.length > 0, `${c.id} produced an empty name`);
    for (const node of graph.nodes) {
      assert.equal(node.pos.length, 3, `${c.id}/${node.id} missing a 3D position`);
      assert.ok(node.baseLatency > 0, `${c.id}/${node.id} has no latency`);
    }
  }
});

test('empty input is rejected with a helpful message', () => {
  assert.throws(() => parseInputOffline('   '), /Please paste architecture text/);
  assert.throws(() => parseInputOffline(null), /Please paste architecture text/);
});

test('compose: services and depends_on become nodes and edges', () => {
  const graph = parseInputOffline(byId('compose-microservices').input);
  assert.equal(graph.name, 'Docker Compose Topology');
  assert.deepEqual(ids(graph), ['web', 'api', 'nginx', 'db', 'cache']);
  assert.equal(graph.edges.length, 6);
  assert.ok(hasEdge(graph, 'web', 'api'));
  assert.ok(hasEdge(graph, 'api', 'db'));
  assert.ok(hasEdge(graph, 'api', 'cache'));
  assert.ok(hasEdge(graph, 'nginx', 'web'));
  assert.equal(graph.nodes.find((n) => n.id === 'db').type, 'Database');
  assert.equal(graph.nodes.find((n) => n.id === 'nginx').type, 'Gateway');
});

test('compose: the env password never survives into the graph', () => {
  const graph = parseInputOffline(byId('compose-microservices').input);
  assert.ok(!JSON.stringify(graph).includes('hunter2supersecret'));
});

test('stack trace: frames chain in call order and the top frame gets the fault', () => {
  const graph = parseInputOffline(byId('stack-trace-js').input);
  assert.equal(graph.name, 'Stack Trace Execution Path');
  assert.deepEqual(ids(graph), ['handler_0', 'processorder_1', 'chargecard_2', 'postgres_db']);
  assert.ok(hasEdge(graph, 'handler_0', 'processorder_1'));
  assert.ok(hasEdge(graph, 'processorder_1', 'chargecard_2'));
  assert.ok(hasEdge(graph, 'chargecard_2', 'postgres_db'));

  const top = graph.nodes.find((n) => n.id === 'chargecard_2');
  assert.equal(top.injectedLatency, 450);
  assert.ok(top.suggestedDiff?.add.includes('withCircuitBreaker'));
});

test('mermaid: labelled arrows keep their protocol', () => {
  const graph = parseInputOffline(byId('mermaid-flowchart').input);
  assert.equal(graph.name, 'Flowchart Topology');
  assert.deepEqual(ids(graph), ['browser', 'edge', 'auth', 'pg', 'redis']);
  const proto = (from, to) => graph.edges.find((e) => e.from === from && e.to === to)?.protocol;
  assert.equal(proto('browser', 'edge'), 'HTTPS');
  assert.equal(proto('edge', 'auth'), 'HTTP');
  assert.equal(proto('auth', 'pg'), 'SQL');
  assert.equal(proto('edge', 'redis'), 'RESP');
  assert.equal(graph.nodes.find((n) => n.id === 'browser').label, 'Web Browser');
});

test('prisma: models hang off the client and relate to each other', () => {
  const graph = parseInputOffline(byId('prisma-schema').input);
  assert.equal(graph.name, 'Prisma Schema (postgresql)');
  assert.deepEqual(ids(graph), ['prisma_client', 'prisma_db', 'model_user', 'model_post']);
  assert.ok(hasEdge(graph, 'prisma_client', 'model_user'));
  assert.ok(hasEdge(graph, 'model_user', 'prisma_db'));
  assert.ok(hasEdge(graph, 'model_post', 'model_user'), 'Post -> User relation edge missing');
  assert.equal(graph.edges.length, 5);
});

test('wrangler: every binding becomes a node behind the worker', () => {
  const graph = parseInputOffline(byId('wrangler-jsonc').input);
  assert.equal(graph.name, 'kairo-edge (Cloudflare Workers)');
  assert.deepEqual(ids(graph), [
    'edge_client',
    'worker',
    'static_assets',
    'd1_kairo-graphs',
    'kv_cache',
    'r2_kairo-assets',
    'queue_extractions',
    'workers_ai',
  ]);
  assert.equal(graph.edges.length, 7);
  assert.ok(hasEdge(graph, 'worker', 'd1_kairo-graphs'));
  assert.ok(hasEdge(graph, 'worker', 'queue_extractions'));
});

test('source code: routes, auth, cache, and database are all detected', () => {
  const graph = parseInputOffline(byId('express-source').input);
  assert.deepEqual(ids(graph), [
    'client',
    'api_handler',
    'auth_service',
    'upstream_api',
    'redis_cache',
    'database',
  ]);
  assert.ok(graph.nodes.find((n) => n.id === 'api_handler').label.includes('/orders/:id'));
  assert.ok(hasEdge(graph, 'api_handler', 'auth_service'));
  assert.ok(hasEdge(graph, 'api_handler', 'redis_cache'));
  assert.ok(hasEdge(graph, 'api_handler', 'database'));
  assert.ok(hasEdge(graph, 'api_handler', 'upstream_api'));
});

test('kairo json: an explicit graph is preserved as written', () => {
  const graph = parseInputOffline(byId('kairo-json').input);
  assert.equal(graph.name, 'Checkout Flow');
  assert.deepEqual(ids(graph), ['web', 'checkout', 'payments', 'orders']);
  assert.equal(graph.edges.length, 3);
  const proto = (from, to) => graph.edges.find((e) => e.from === from && e.to === to)?.protocol;
  assert.equal(proto('web', 'checkout'), 'gRPC');
  assert.equal(proto('checkout', 'payments'), 'HTTPS');
  assert.equal(proto('checkout', 'orders'), 'SQL');
});

test('repo digest: folders and manifests drive the inferred tiers', () => {
  const graph = parseInputOffline(byId('repo-digest').input);
  assert.ok(graph.name.includes('acme/shop'), `unexpected name: ${graph.name}`);
  assert.deepEqual(ids(graph), ['client', 'api_service', 'redis_cache', 'database']);
  assert.equal(graph.nodes.find((n) => n.id === 'api_service').label, 'Express Server');
  assert.ok(hasEdge(graph, 'client', 'api_service'));
  assert.ok(hasEdge(graph, 'api_service', 'database'));
});

test('credentials in source never reach the graph', () => {
  for (const c of EVAL_CASES) {
    const graph = parseInputOffline(c.input);
    const serialized = JSON.stringify(graph);
    for (const secret of c.forbidden ?? []) {
      assert.ok(!serialized.includes(secret), `${c.id} leaked ${secret.slice(0, 6)}…`);
    }
  }
});

test('plain english still yields a graph', () => {
  const graph = parseInputOffline(byId('plain-english').input);
  assert.ok(graph.nodes.length >= 3);
  assert.ok(graph.edges.length >= 2);
});

// Known gaps the eval harness surfaced. `todo` records them without freezing the buggy output,
// and flips to a silent pass once the parser is fixed.
test(
  'KNOWN GAP: an absolute URL with a path keeps its host instead of collapsing to "Upstream Service"',
  { todo: 'outbound regex only captures bare origins, so /v1/charges-style paths fall through' },
  () => {
    const graph = parseInputOffline(byId('express-source').input);
    assert.ok(
      graph.nodes.some((n) => n.label.includes('stripe')),
      'expected a node labelled with the api.stripe.com host'
    );
  }
);

test(
  'KNOWN GAP: prose that merely mentions Kafka is not treated as source code',
  { todo: 'the code-signal regex matches a bare "kafka" token' },
  () => {
    const graph = parseInputOffline(byId('plain-english').input);
    assert.ok(
      graph.nodes.some((n) => /postgres/i.test(`${n.id} ${n.label}`)),
      'expected the Postgres database from the sentence to be present'
    );
  }
);
