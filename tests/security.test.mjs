import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadModules, closeHarness } from './harness.mjs';

const { '/src/core/securityGuard.ts': guard } = await loadModules(['/src/core/securityGuard.ts']);
after(closeHarness);

const {
  redactSecrets,
  sanitizeLabel,
  escapeHtml,
  safeJsonParse,
  validatePublicUrl,
  normalizeAndValidateGraph,
  assignTopologicalLayout,
  inferGlassAndIcon,
} = guard;

test('redactSecrets: provider key shapes are replaced', () => {
  const cases = [
    'hf_abcdefghijklmnop',
    'gsk_abcdefghijklmnop',
    'sk-ant-api03-abcdefghij',
    'AIzaSyA1234567890abcdefghijk',
    'AKIAIOSFODNN7EXAMPLE',
    'ghp_abcdefghijklmnop',
    'github_pat_11ABCDEFG0123456789_abcdefghij',
    'xoxb-1234567890-abcdefghij',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N',
  ];
  for (const secret of cases) {
    const out = redactSecrets(`key=${secret} end`);
    assert.ok(!out.includes(secret), `${secret.slice(0, 8)}… survived redaction`);
    assert.ok(out.includes('[REDACTED_KEY]'), `no marker for ${secret.slice(0, 8)}…`);
  }
});

test('redactSecrets: bearer tokens are replaced once, not mangled', () => {
  assert.equal(
    redactSecrets('Authorization: Bearer abc.def-ghi_jkl'),
    'Authorization: Bearer [REDACTED_KEY]'
  );
});

test('redactSecrets: secret-looking env assignments are replaced', () => {
  // The replacement keeps the key and separator but not the spacing around the value,
  // so assert on the value being gone rather than on the exact whitespace.
  const cases = [
    ['POSTGRES_PASSWORD=hunter2', 'hunter2', 'POSTGRES_PASSWORD=[REDACTED_KEY]'],
    ['API_KEY: "abcdef123456"', 'abcdef123456', 'API_KEY:[REDACTED_KEY]'],
    ['AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI', 'wJalrXUtnFEMI', 'AWS_SECRET_ACCESS_KEY=[REDACTED_KEY]'],
  ];
  for (const [input, secret, expected] of cases) {
    const out = redactSecrets(input);
    assert.ok(!out.includes(secret), `value survived: ${input}`);
    assert.equal(out, expected);
  }
});

test('redactSecrets: ordinary code and config are left alone', () => {
  const untouched = [
    'const token = getToken();',
    'NODE_ENV=production',
    'API_TIMEOUT=5000',
    'DEBUG=true',
    'SECRET_NAME=${MY_SECRET}',
    'DB_PASSWORD=<your-password>',
    'TOKEN=abc',
    'DATABASE_URL=postgres://user:pass@db:5432/app',
  ];
  for (const line of untouched) {
    assert.equal(redactSecrets(line), line, `over-redacted: ${line}`);
  }
});

test('sanitizeLabel strips markup, collapses space, truncates, and falls back', () => {
  assert.equal(sanitizeLabel('<script>alert(1)</script>Billing', 'x'), 'Billing');
  assert.equal(sanitizeLabel('<b>Pay</b>  Service', 'x'), 'Pay Service');
  assert.equal(sanitizeLabel('', 'Fallback'), 'Fallback');
  assert.equal(sanitizeLabel(null, 'Fallback'), 'Fallback');

  const long = sanitizeLabel('a'.repeat(60), 'x', 10);
  assert.equal(long.length, 10);
  assert.ok(long.endsWith('…'));
});

test('escapeHtml neutralises every markup character', () => {
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

test('safeJsonParse tolerates fences and trailing commentary', () => {
  assert.deepEqual(safeJsonParse('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(safeJsonParse('Here you go: {"a":1} — hope that helps'), { a: 1 });
  assert.deepEqual(safeJsonParse('[{"id":"x"}]'), [{ id: 'x' }]);
  assert.throws(() => safeJsonParse('   '), /Empty JSON input/);
});

test('safeJsonParse drops prototype-polluting keys', () => {
  const parsed = safeJsonParse('{"__proto__":{"polluted":true},"constructor":{"x":1},"ok":1}');
  assert.deepEqual(parsed, { ok: 1 });
  assert.equal({}.polluted, undefined);
});

test('validatePublicUrl enforces https, no credentials, and the host allowlist', () => {
  assert.equal(validatePublicUrl('https://github.com/acme/shop').hostname, 'github.com');
  assert.throws(() => validatePublicUrl('http://github.com/a/b'), /Only HTTPS URLs/);
  assert.throws(() => validatePublicUrl('https://user:pw@github.com/a/b'), /embedded credentials/);
  assert.throws(() => validatePublicUrl('https://evil.example.com/x'), /not on the allowlist/);
  assert.throws(() => validatePublicUrl('nonsense'), /Invalid URL format/);
  assert.throws(() => validatePublicUrl(''), /Please enter a valid HTTPS URL/);
});

test('normalizeAndValidateGraph rejects a graph with no usable nodes', () => {
  assert.throws(() => normalizeAndValidateGraph({}), /No valid service nodes found/);
  assert.throws(() => normalizeAndValidateGraph({ nodes: ['nope', 42] }), /No valid service nodes/);
});

test('normalizeAndValidateGraph caps size, dedupes ids, and drops bad edges', () => {
  const nodes = Array.from({ length: 40 }, (_, i) => ({ id: 'svc', label: `Svc ${i}` }));
  nodes.push({ id: 'svc', label: 'dupe' });
  const edges = [
    { from: 'svc', to: 'svc' },
    { from: 'svc', to: 'missing_node' },
    ...Array.from({ length: 80 }, (_, i) => ({
      from: `svc_${(i % 10) + 2}`,
      to: `svc_${((i + 3) % 10) + 2}`,
      protocol: `P${i}`,
    })),
  ];
  const graph = normalizeAndValidateGraph({ nodes, edges });

  assert.equal(graph.nodes.length, 36, 'node cap is 36');
  assert.equal(new Set(graph.nodes.map((n) => n.id)).size, graph.nodes.length, 'ids not unique');
  assert.ok(graph.edges.length <= 72, 'edge cap is 72');
  assert.ok(!graph.edges.some((e) => e.from === e.to), 'self edge survived');
  assert.ok(!graph.edges.some((e) => e.to === 'missing_node'), 'dangling edge survived');
  assert.ok(!graph.edges.some((e) => e.from === 'svc' && e.to === 'svc'));
});

test('normalizeAndValidateGraph clamps numbers into their declared ranges', () => {
  const graph = normalizeAndValidateGraph({
    nodes: [
      { id: 'a', label: 'A', baseLatency: 999999, injectedLatency: 99999, maxRps: 1 },
      { id: 'b', label: 'B', baseLatency: -50, injectedLatency: -5, maxRps: 1e9 },
    ],
  });
  const [a, b] = graph.nodes;
  assert.equal(a.baseLatency, 10000);
  assert.equal(a.injectedLatency, 2000);
  assert.equal(a.maxRps, 100);
  assert.equal(b.baseLatency, 1);
  assert.equal(b.injectedLatency, 0);
  assert.equal(b.maxRps, 50000);
});

test('normalizeAndValidateGraph recovers an invalid glass/icon by inference', () => {
  const graph = normalizeAndValidateGraph({
    nodes: [{ id: 'pg', label: 'Postgres DB', type: 'Database', glass: 'NotAColour', icon: 'nope' }],
  });
  assert.equal(graph.nodes[0].glass, 'SoftDustyRose');
  assert.equal(graph.nodes[0].icon, 'db');
});

test('normalizeAndValidateGraph lays out nodes that arrive without positions', () => {
  const graph = normalizeAndValidateGraph({
    nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }],
    edges: [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ],
  });
  const positions = new Set(graph.nodes.map((n) => n.pos.join(',')));
  assert.equal(positions.size, 3, 'nodes overlap after layout');
  assert.ok(graph.nodes.every((n) => n.pos.every(Number.isFinite)));
});

test('assignTopologicalLayout terminates on a cycle', () => {
  const nodes = [
    { id: 'a', pos: [0, 0, 0] },
    { id: 'b', pos: [0, 0, 0] },
    { id: 'c', pos: [0, 0, 0] },
  ];
  const edges = [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
    { from: 'c', to: 'a' },
  ];
  assignTopologicalLayout(nodes, edges);
  assert.ok(nodes.every((n) => n.pos.every(Number.isFinite)));
});

test('normalizeAndValidateGraph redacts the source text it stores', () => {
  const graph = normalizeAndValidateGraph(
    { nodes: [{ id: 'a', label: 'A' }], source: 'token hf_abcdefghijklmnop leaked' },
    ''
  );
  assert.ok(!graph.source.includes('hf_abcdefghijklmnop'));
});

test('a hostile payload cannot pollute Object.prototype', () => {
  const hostile = JSON.parse(
    '{"nodes":[{"id":"a","label":"A","__proto__":{"polluted":true}}],"edges":[]}'
  );
  normalizeAndValidateGraph(hostile);
  assert.equal({}.polluted, undefined);
});

test('inferGlassAndIcon maps common stack words to palette entries', () => {
  assert.deepEqual(
    [inferGlassAndIcon('', 'Postgres DB').glass, inferGlassAndIcon('', 'Postgres DB').icon],
    ['SoftDustyRose', 'db']
  );
  assert.equal(inferGlassAndIcon('', 'Redis Cache').icon, 'queue');
  assert.equal(inferGlassAndIcon('', 'API Gateway').icon, 'gateway');
  assert.equal(inferGlassAndIcon('', 'Stripe Payments').icon, 'bank');
  assert.equal(inferGlassAndIcon('', 'Kafka').icon, 'queue');
  assert.equal(inferGlassAndIcon('', 'Mystery Box').glass, 'SoftPeriwinkle');
});
