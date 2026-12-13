import { loadModules, closeHarness } from './harness.mjs';
import { EVAL_CASES, scoreGraph, formatReport } from './fixtures.mjs';

const { '/src/engine/localCodeParser.ts': parser } = await loadModules([
  '/src/engine/localCodeParser.ts',
]);

const results = [];
try {
  for (const c of EVAL_CASES) {
    let graph = null;
    try {
      graph = parser.parseInputOffline(c.input);
    } catch (err) {
      console.log(`\n## ${c.id} THREW: ${err.message}`);
      results.push({ id: c.id, score: 0, misses: ['threw'] });
      continue;
    }
    const r = scoreGraph(graph, c);
    results.push({ id: c.id, ...r });
    console.log(`\n## ${c.id} — ${graph.name}`);
    console.log(
      '   nodes: ' +
        graph.nodes.map((n) => `${n.id}[${n.label}|${n.type}]`).join(' ')
    );
    console.log(
      '   edges: ' + graph.edges.map((e) => `${e.from}->${e.to}:${e.protocol}`).join(' ')
    );
  }
} finally {
  console.log(formatReport('OFFLINE BASELINE', results));
  await closeHarness();
}
