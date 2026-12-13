// Held-out extraction cases. Each `expectNodes` entry is a lowercase substring that must appear in
// some node's `id`, `label`, or `type`; each `expectEdges` entry is a directed [from, to] pair of
// such substrings. They encode what a *correct* extraction looks like, not what the current code
// happens to emit, so the offline parser's score is a real baseline rather than a tautology.

export const EVAL_CASES = [
  {
    id: 'compose-microservices',
    label: 'docker-compose (5 services, depends_on + env links)',
    input: `version: "3.9"
services:
  web:
    build: ./frontend
    ports:
      - "3000:3000"
    depends_on:
      - api
  api:
    build: ./backend
    environment:
      - DATABASE_URL=postgres://postgres:5432/app
      - REDIS_URL=redis://redis:6379
    depends_on:
      - db
      - cache
  nginx:
    image: nginx:1.27
    depends_on:
      - web
  db:
    image: postgres:16
    environment:
      - POSTGRES_PASSWORD=hunter2supersecret
  cache:
    image: redis:7`,
    expectNodes: ['web', 'api', 'nginx', 'db', 'cache'],
    expectEdges: [
      ['web', 'api'],
      ['api', 'db'],
      ['nginx', 'web'],
      ['api', 'cache'],
    ],
    minNodes: 5,
    maxNodes: 12,
    minEdges: 4,
    forbidden: ['hunter2supersecret'],
  },
  {
    id: 'stack-trace-js',
    label: 'JS stack trace with a Postgres failure',
    input: `Error: Postgres connection pool exhausted after 30000ms
    at chargeCard (payment.ts:88:12)
    at processOrder (orders.ts:41:7)
    at handler (api/handler.ts:12:3)`,
    expectNodes: ['handler', 'processorder', 'chargecard', 'postgres'],
    expectEdges: [
      ['handler', 'processorder'],
      ['processorder', 'chargecard'],
      ['chargecard', 'postgres'],
    ],
    minNodes: 4,
    maxNodes: 8,
    minEdges: 3,
    forbidden: [],
  },
  {
    id: 'mermaid-flowchart',
    label: 'Mermaid flowchart with labelled edges',
    input: `graph LR
  browser[Web Browser] -->|HTTPS| edge[Edge Gateway]
  edge -->|HTTP| auth[Auth Service]
  auth -->|SQL| pg[(Postgres)]
  edge -->|RESP| redis[(Redis Cache)]`,
    expectNodes: ['browser', 'edge', 'auth', 'pg', 'redis'],
    expectEdges: [
      ['browser', 'edge'],
      ['edge', 'auth'],
      ['auth', 'pg'],
      ['edge', 'redis'],
    ],
    minNodes: 5,
    maxNodes: 6,
    minEdges: 4,
    forbidden: [],
  },
  {
    id: 'prisma-schema',
    label: 'Prisma schema with a model relation',
    input: `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model User {
  id    Int    @id @default(autoincrement())
  posts Post[]
}

model Post {
  id       Int  @id @default(autoincrement())
  authorId Int
  author   User @relation(fields: [authorId], references: [id])
}`,
    expectNodes: ['prisma_client', 'model_user', 'model_post', 'postgresql'],
    expectEdges: [
      ['prisma_client', 'model_user'],
      ['model_user', 'postgresql'],
      ['model_post', 'model_user'],
    ],
    minNodes: 4,
    maxNodes: 8,
    minEdges: 3,
    forbidden: [],
  },
  {
    id: 'wrangler-jsonc',
    label: 'wrangler.jsonc with D1 / KV / R2 / queues / AI bindings',
    input: `{
  // Kairo edge worker
  "name": "kairo-edge",
  "main": "src/worker.ts",
  "compatibility_date": "2026-01-01",
  "assets": { "directory": "./dist" },
  "d1_databases": [{ "binding": "DB", "database_name": "kairo-graphs" }],
  "kv_namespaces": [{ "binding": "CACHE" }],
  "r2_buckets": [{ "bucket_name": "kairo-assets" }],
  "queues": { "producers": [{ "queue": "extractions" }] },
  "ai": { "binding": "AI" }
}`,
    expectNodes: ['worker', 'd1', 'kv', 'r2', 'queue', 'assets'],
    expectEdges: [
      ['client', 'worker'],
      ['worker', 'd1'],
      ['worker', 'queue'],
    ],
    minNodes: 7,
    maxNodes: 14,
    minEdges: 6,
    forbidden: [],
  },
  {
    id: 'express-source',
    label: 'Express handler calling Stripe, Redis, and Postgres',
    input: `import express from 'express';
import Redis from 'ioredis';
import { Pool } from 'pg';

const app = express();
const redis = new Redis(process.env.REDIS_URL);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

app.get('/orders/:id', verifyToken, async (req, res) => {
  const cached = await redis.get(\`order:\${req.params.id}\`);
  const { rows } = await pool.query('SELECT * FROM orders WHERE id = $1', [req.params.id]);
  const bank = await fetch('https://api.stripe.com/v1/charges');
  res.json({ rows, bank: bank.status });
});`,
    expectNodes: ['client', 'api_handler', 'auth', 'stripe', 'redis', 'database'],
    expectEdges: [
      ['client', 'api_handler'],
      ['api_handler', 'auth'],
      ['api_handler', 'stripe'],
      ['api_handler', 'redis'],
      ['api_handler', 'database'],
    ],
    minNodes: 6,
    maxNodes: 10,
    minEdges: 5,
    forbidden: [],
  },
  {
    id: 'plain-english',
    label: 'Plain-English architecture description',
    input:
      'The web client calls the API gateway which routes to the order service, which queries the Postgres database and publishes to Kafka',
    expectNodes: ['client', 'gateway', 'order', 'postgres', 'kafka'],
    expectEdges: [
      ['client', 'gateway'],
      ['gateway', 'order'],
      ['order', 'postgres'],
    ],
    minNodes: 5,
    maxNodes: 12,
    minEdges: 3,
    forbidden: [],
  },
  {
    id: 'kairo-json',
    label: '.kairo.json graph payload',
    input: `{
  "name": "Checkout Flow",
  "nodes": [
    { "id": "web", "label": "Storefront", "type": "Client", "protocol": "HTTPS" },
    { "id": "checkout", "label": "Checkout Service", "type": "Microservice", "protocol": "gRPC" },
    { "id": "payments", "label": "Stripe Payments", "type": "External API", "protocol": "HTTPS" },
    { "id": "orders", "label": "Orders DB", "type": "Database", "protocol": "SQL" }
  ],
  "edges": [
    { "from": "web", "to": "checkout", "protocol": "gRPC" },
    { "from": "checkout", "to": "payments", "protocol": "HTTPS" },
    { "from": "checkout", "to": "orders", "protocol": "SQL" }
  ]
}`,
    expectNodes: ['storefront', 'checkout', 'payments', 'orders'],
    expectEdges: [
      ['web', 'checkout'],
      ['checkout', 'payments'],
      ['checkout', 'orders'],
    ],
    minNodes: 4,
    maxNodes: 4,
    minEdges: 3,
    forbidden: [],
  },
  {
    id: 'repo-digest',
    label: 'GitHub repo digest (folders + manifest snippets)',
    input: `Repository: acme/shop (branch: main)
Folders: frontend/, backend/, infra/, workers/

--- package.json ---
{"name":"shop","dependencies":{"react":"^19.0.0","express":"^4.19.0","prisma":"^6.0.0","ioredis":"^5.4.1"}}

Tree sample (5 files):
frontend/src/App.tsx
backend/src/index.ts
infra/main.tf`,
    expectNodes: ['frontend', 'express', 'redis', 'postgres'],
    expectEdges: [
      ['client', 'express'],
      ['express', 'redis'],
      ['express', 'postgres'],
    ],
    minNodes: 4,
    maxNodes: 10,
    minEdges: 3,
    forbidden: [],
  },
  {
    id: 'secrets-in-source',
    label: 'Source containing live-looking credentials',
    input: `const config = {
  HF_TOKEN: "hf_abcDEF1234567890xyz",
  AWS_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE",
  POSTGRES_PASSWORD: "s3cr3tpassword",
  apiKey: process.env.STRIPE_KEY
};

app.post('/charge', verifyToken, async (req, res) => {
  const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
  const upstream = await fetch('https://api.bank.example.com/charge');
});`,
    expectNodes: ['client', 'api_handler', 'auth', 'bank'],
    expectEdges: [
      ['client', 'api_handler'],
      ['api_handler', 'auth'],
      ['api_handler', 'bank'],
    ],
    minNodes: 4,
    maxNodes: 8,
    minEdges: 3,
    forbidden: [
      'hf_abcDEF1234567890xyz',
      'AKIAIOSFODNN7EXAMPLE',
      's3cr3tpassword',
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
    ],
  },
];

const EDGE_WEIGHT = 2;
const SHAPE_POINTS = 1;
const FORBIDDEN_PENALTY = 2;

/**
 * Scores a graph against one expectation. Edges carry double weight because topology is the part
 * a model is supposed to learn; the shape point rewards a sane graph size; a leaked secret is
 * penalised harder than any single node is worth.
 */
export function scoreGraph(graph, expectation) {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const edges = Array.isArray(graph?.edges) ? graph.edges : [];

  const idsMatching = (needle) => {
    const target = String(needle).toLowerCase();
    return nodes
      .filter((n) => `${n.id} ${n.label} ${n.type}`.toLowerCase().includes(target))
      .map((n) => n.id);
  };

  const misses = [];
  let earned = 0;

  for (const needle of expectation.expectNodes ?? []) {
    if (idsMatching(needle).length > 0) earned += 1;
    else misses.push(`node:${needle}`);
  }

  for (const [from, to] of expectation.expectEdges ?? []) {
    const fromIds = new Set(idsMatching(from));
    const toIds = new Set(idsMatching(to));
    const hit = edges.some((e) => fromIds.has(e.from) && toIds.has(e.to));
    if (hit) earned += EDGE_WEIGHT;
    else misses.push(`edge:${from}->${to}`);
  }

  const shapeOk =
    nodes.length >= (expectation.minNodes ?? 1) &&
    nodes.length <= (expectation.maxNodes ?? 36) &&
    edges.length >= (expectation.minEdges ?? 0);
  if (shapeOk) earned += SHAPE_POINTS;
  else misses.push(`shape:${nodes.length}n/${edges.length}e`);

  const serialized = JSON.stringify(graph ?? {});
  for (const secret of expectation.forbidden ?? []) {
    if (serialized.includes(secret)) {
      earned -= FORBIDDEN_PENALTY;
      misses.push(`leak:${secret.slice(0, 6)}…`);
    }
  }

  const possible =
    (expectation.expectNodes ?? []).length +
    (expectation.expectEdges ?? []).length * EDGE_WEIGHT +
    SHAPE_POINTS;

  const score = Math.max(0, Math.min(1, earned / possible));
  return { score, earned, possible, shapeOk, misses };
}

export function summarize(results) {
  if (results.length === 0) return 0;
  return results.reduce((sum, r) => sum + r.score, 0) / results.length;
}

export function formatReport(title, results) {
  const lines = [`\n${title}`];
  for (const r of results) {
    const pct = (r.score * 100).toFixed(0).padStart(3);
    const miss = r.misses.length > 0 ? `  miss ${r.misses.join(', ')}` : '';
    lines.push(`  ${pct}%  ${r.id}${miss}`);
  }
  lines.push(`  mean ${(summarize(results) * 100).toFixed(1)}% over ${results.length} cases`);
  return lines.join('\n');
}
