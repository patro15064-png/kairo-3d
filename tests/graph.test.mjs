import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadModules, closeHarness } from './harness.mjs';

const {
  '/src/core/securityGuard.ts': guard,
  '/src/engine/exportShare.ts': share,
} = await loadModules(['/src/core/securityGuard.ts', '/src/engine/exportShare.ts']);
after(closeHarness);

const { normalizeAndValidateGraph } = guard;
const { exportGraphAsMermaid, encodeGraphToHash, restoreFromLocationHash } = share;

function sampleGraph() {
  return normalizeAndValidateGraph({
    name: 'Mermaid Test',
    nodes: [
      { id: 'end', label: 'End "Node"' },
      { id: 'api', label: 'API' },
      { id: '1st', label: 'First' },
    ],
    edges: [
      { from: 'end', to: 'api', protocol: 'HTTP|1' },
      { from: 'api', to: '1st', protocol: 'SQL' },
    ],
  });
}

test('mermaid export starts with a graph declaration and one line per node', () => {
  const out = exportGraphAsMermaid(sampleGraph());
  const lines = out.split('\n');
  assert.equal(lines[0], 'graph LR');
  assert.equal(lines.length, 1 + 3 + 2);
});

test('mermaid export prefixes reserved and digit-leading ids', () => {
  const out = exportGraphAsMermaid(sampleGraph());
  assert.ok(out.includes('node_end["'), 'reserved id "end" was not prefixed');
  assert.ok(out.includes('node_1st["'), 'digit-leading id was not prefixed');
  assert.ok(!/^\s*end\[/m.test(out));
});

test('mermaid export escapes quotes and pipes so the diagram still renders', () => {
  const out = exportGraphAsMermaid(sampleGraph());
  assert.ok(out.includes(`node_end["End 'Node'`), 'double quote survived into a label');
  assert.ok(out.includes('-->|HTTP/1|'), 'pipe in a protocol was not escaped');
  assert.ok(!out.includes('HTTP|1|'));
});

test('mermaid export annotates crashed, cascaded, and cyclic elements', () => {
  const graph = sampleGraph();
  graph.nodes[0].crashed = true;
  graph.nodes[1].cascadedFailure = true;
  graph.edges[1].inCycle = true;

  const out = exportGraphAsMermaid(graph);
  assert.ok(out.includes('[CRASHED]'));
  assert.ok(out.includes('[CASCADED]'));
  assert.ok(out.includes('[CYCLE]'));
});

test('share hash round-trips a graph and its request rate', () => {
  const graph = sampleGraph();
  const hash = encodeGraphToHash(graph, 4200);
  assert.ok(hash.startsWith('#g='));

  const restored = restoreFromLocationHash(hash);
  assert.equal(restored.kind, 'graph');
  assert.equal(restored.rps, 4200);
  assert.equal(restored.graph.name, graph.name);
  assert.deepEqual(
    restored.graph.nodes.map((n) => n.id),
    graph.nodes.map((n) => n.id)
  );
  assert.deepEqual(
    restored.graph.edges.map((e) => `${e.from}->${e.to}`),
    graph.edges.map((e) => `${e.from}->${e.to}`)
  );
});

test('preset hashes resolve only for real preset keys', () => {
  assert.deepEqual(restoreFromLocationHash('#preset=upi'), { kind: 'preset', presetKey: 'upi' });
});

test('prototype-chain preset names are rejected', () => {
  // `in` would resolve these to Object's members and crash loadPreset.
  for (const key of ['constructor', 'toString', '__proto__', 'valueOf', 'hasOwnProperty']) {
    assert.equal(restoreFromLocationHash(`#preset=${key}`), null, `${key} was accepted`);
  }
});

test('malformed hashes resolve to null instead of throwing', () => {
  assert.equal(restoreFromLocationHash(''), null);
  assert.equal(restoreFromLocationHash('#g='), null);
  assert.equal(restoreFromLocationHash('#g=not-valid-compressed-data'), null);
  assert.equal(restoreFromLocationHash('#preset='), null);
  assert.equal(restoreFromLocationHash('#unknown=1'), null);
});
