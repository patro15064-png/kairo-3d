import { getRegisteredParserAdapters } from '../core/pluginRegistry';
import {
  assignTopologicalLayout,
  inferGlassAndIcon,
  normalizeAndValidateGraph,
  redactSecrets,
  safeJsonParse,
  sanitizeLabel,
} from '../core/securityGuard';
import type { SafeEdge, SafeExecutionGraph, SafeNode, SuggestedDiff } from '../core/types';

function estimateLatencyByType(type: string, label: string): number {
  const lower = `${type} ${label}`.toLowerCase();
  if (/(redis|memcache|cache|kv)/.test(lower)) return 3;
  if (/(client|user|cdn|edge|frontend|assets)/.test(lower)) return 6;
  if (/(gateway|proxy|lb|load balancer|traefik|nginx|caddy)/.test(lower)) return 10;
  if (/(auth|jwt|middleware|limiter)/.test(lower)) return 14;
  if (/(kafka|queue|broker|rabbit|sqs|amqp|nats|celery)/.test(lower)) return 18;
  if (/(db|postgres|mysql|mongo|sql|ledger|d1|prisma|r2|storage)/.test(lower)) return 24;
  if (/(bank|external|stripe|webhook|partner)/.test(lower)) return 135;
  return 16;
}

function makeNode(
  idRaw: string,
  labelRaw: string,
  protocol = 'HTTP',
  opts?: { injectedLatency?: number; suggestedDiff?: SuggestedDiff; typeHint?: string }
): SafeNode {
  const label = sanitizeLabel(labelRaw, 'Service', 44);
  const id =
    idRaw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'service';
  const inferred = inferGlassAndIcon(opts?.typeHint ?? '', label);
  return {
    id,
    label,
    type: inferred.type,
    glass: inferred.glass,
    icon: inferred.icon,
    protocol: sanitizeLabel(protocol, 'HTTP', 20),
    baseLatency: estimateLatencyByType(inferred.type, label),
    maxRps: 2500,
    pos: [0, 0, 0],
    injectedLatency: opts?.injectedLatency ?? 0,
    crashed: false,
    circuitBreaker: false,
    suggestedDiff: opts?.suggestedDiff,
  };
}

function createGraphBuilder(): {
  nodes: SafeNode[];
  edges: SafeEdge[];
  addUnique: (node: SafeNode) => SafeNode;
  addEdge: (from: string, to: string, protocol: string) => void;
} {
  const nodes: SafeNode[] = [];
  const edges: SafeEdge[] = [];
  const edgeKeys = new Set<string>();

  const addUnique = (node: SafeNode): SafeNode => {
    const existing = nodes.find((n) => n.id === node.id);
    if (existing) return existing;
    nodes.push(node);
    return node;
  };

  const addEdge = (from: string, to: string, protocol: string): void => {
    if (!from || !to || from === to) return;
    const key = `${from}->${to}:${protocol}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ from, to, protocol });
  };

  return { nodes, edges, addUnique, addEdge };
}

function cleanMermaidToken(token: string): { id: string; label: string } {
  const raw = token.trim().replace(/;$/, '').trim();
  const shapeMatch = raw.match(
    /^([A-Za-z0-9_.-]+)\s*(?:\[\((.+?)\)\]|\(\((.+?)\)\)|\[(.+?)\]|\((.+?)\)|\{(.+?)\})$/
  );
  if (shapeMatch) {
    const id = shapeMatch[1];
    const label = (
      shapeMatch[2] ||
      shapeMatch[3] ||
      shapeMatch[4] ||
      shapeMatch[5] ||
      shapeMatch[6] ||
      id
    )
      .replace(/^["']|["']$/g, '')
      .trim();
    return { id, label };
  }
  const clean = raw.replace(/^["']|["']$/g, '').trim();
  return { id: clean, label: clean };
}

function stripJsoncComments(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < raw.length && raw[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
      i++;
      continue;
    }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function tryParseWranglerConfig(text: string): SafeExecutionGraph | null {
  const isWranglerJson =
    /"(compatibility_date|d1_databases|kv_namespaces|r2_buckets|durable_objects|queues|assets|main)"/i.test(
      text
    );
  const isWranglerToml =
    /^\s*compatibility_date\s*=/m.test(text) || /^\s*\[\[(?:d1_databases|kv_namespaces|r2_buckets|queues\.producers|queues\.consumers)\]\]/m.test(text);

  if (!isWranglerJson && !isWranglerToml) return null;

  const { nodes, edges, addUnique, addEdge } = createGraphBuilder();

  let workerName = 'Cloudflare Worker';
  let hasAssets = false;
  const d1Names: string[] = [];
  const kvNames: string[] = [];
  const r2Names: string[] = [];
  const doNames: string[] = [];
  const queueNames: string[] = [];
  const svcNames: string[] = [];
  let hasAi = false;

  if (isWranglerJson) {
    try {
      const parsed = safeJsonParse(stripJsoncComments(text)) as Record<string, unknown>;
      if (typeof parsed.name === 'string' && parsed.name.trim()) {
        workerName = parsed.name.trim();
      }
      hasAssets = Boolean(parsed.assets);
      hasAi = Boolean(parsed.ai);

      if (Array.isArray(parsed.d1_databases)) {
        for (const db of parsed.d1_databases) {
          if (db && typeof db === 'object') {
            const d = db as Record<string, unknown>;
            d1Names.push(String(d.database_name || d.binding || 'D1 Database'));
          }
        }
      }
      if (Array.isArray(parsed.kv_namespaces)) {
        for (const kv of parsed.kv_namespaces) {
          if (kv && typeof kv === 'object') {
            kvNames.push(String((kv as Record<string, unknown>).binding || 'KV Cache'));
          }
        }
      }
      if (Array.isArray(parsed.r2_buckets)) {
        for (const r2 of parsed.r2_buckets) {
          if (r2 && typeof r2 === 'object') {
            const r = r2 as Record<string, unknown>;
            r2Names.push(String(r.bucket_name || r.binding || 'R2 Bucket'));
          }
        }
      }
      if (parsed.durable_objects && typeof parsed.durable_objects === 'object') {
        const bindings = (parsed.durable_objects as Record<string, unknown>).bindings;
        if (Array.isArray(bindings)) {
          for (const b of bindings) {
            if (b && typeof b === 'object') {
              const obj = b as Record<string, unknown>;
              doNames.push(String(obj.class_name || obj.name || 'Durable Object'));
            }
          }
        }
      }
      if (parsed.queues && typeof parsed.queues === 'object') {
        const qObj = parsed.queues as Record<string, unknown>;
        for (const key of ['producers', 'consumers']) {
          const list = qObj[key];
          if (Array.isArray(list)) {
            for (const q of list) {
              if (q && typeof q === 'object') {
                queueNames.push(String((q as Record<string, unknown>).queue || 'Queue'));
              }
            }
          }
        }
      }
      if (Array.isArray(parsed.services)) {
        for (const s of parsed.services) {
          if (s && typeof s === 'object') {
            const obj = s as Record<string, unknown>;
            svcNames.push(String(obj.service || obj.binding || 'Service Worker'));
          }
        }
      }
    } catch {
      // Fall through to regex extraction for truncated JSONC snippets
    }
  }

  // Regex fallback for TOML or truncated JSONC
  if (d1Names.length === 0 && kvNames.length === 0 && r2Names.length === 0 && doNames.length === 0 && queueNames.length === 0) {
    const nameMatch = text.match(/(?:"name"|name)\s*[:=]\s*["']([^"']+)["']/);
    if (nameMatch) workerName = nameMatch[1];
    hasAssets = /"?assets"?\s*[:=]/.test(text);
    hasAi = /"?ai"?\s*[:=]/.test(text);
    for (const m of text.matchAll(/database_name\s*[:=]\s*["']([^"']+)["']/g)) d1Names.push(m[1]);
    for (const m of text.matchAll(/bucket_name\s*[:=]\s*["']([^"']+)["']/g)) r2Names.push(m[1]);
    for (const m of text.matchAll(/class_name\s*[:=]\s*["']([^"']+)["']/g)) doNames.push(m[1]);
    for (const m of text.matchAll(/queue\s*[:=]\s*["']([^"']+)["']/g)) queueNames.push(m[1]);
    if (kvNames.length === 0 && /kv_namespaces/.test(text)) kvNames.push('KV Namespace');
  }

  const clientNode = addUnique(makeNode('edge_client', 'Edge Client', 'HTTP/3'));
  const workerNode = addUnique(
    makeNode('worker', workerName, 'HTTP/3', { typeHint: 'Gateway' })
  );
  addEdge(clientNode.id, workerNode.id, 'HTTPS');

  if (hasAssets) {
    const assetsNode = addUnique(makeNode('static_assets', 'Static Assets', 'CDN', { typeHint: 'Client' }));
    addEdge(clientNode.id, assetsNode.id, 'HTTP/3');
  }
  for (const name of d1Names.slice(0, 4)) {
    const dbNode = addUnique(makeNode(`d1_${name}`, `D1: ${name}`, 'SQL', { typeHint: 'Database' }));
    addEdge(workerNode.id, dbNode.id, 'SQL');
  }
  for (const name of kvNames.slice(0, 4)) {
    const kvNode = addUnique(makeNode(`kv_${name}`, `KV: ${name}`, 'KV', { typeHint: 'Cache' }));
    addEdge(workerNode.id, kvNode.id, 'KV');
  }
  for (const name of r2Names.slice(0, 4)) {
    const r2Node = addUnique(makeNode(`r2_${name}`, `R2: ${name}`, 'S3', { typeHint: 'Database' }));
    addEdge(workerNode.id, r2Node.id, 'R2');
  }
  for (const name of doNames.slice(0, 4)) {
    const doNode = addUnique(makeNode(`do_${name}`, `DO: ${name}`, 'RPC', { typeHint: 'Compute' }));
    addEdge(workerNode.id, doNode.id, 'DO Stub');
  }
  for (const name of queueNames.slice(0, 4)) {
    const qNode = addUnique(makeNode(`queue_${name}`, `Queue: ${name}`, 'Queue', { typeHint: 'Broker' }));
    addEdge(workerNode.id, qNode.id, 'Queue');
  }
  for (const name of svcNames.slice(0, 4)) {
    const sNode = addUnique(makeNode(`svc_${name}`, `Worker: ${name}`, 'RPC', { typeHint: 'Microservice' }));
    addEdge(workerNode.id, sNode.id, 'Service');
  }
  if (hasAi) {
    const aiNode = addUnique(makeNode('workers_ai', 'Workers AI', 'RPC', { typeHint: 'Compute' }));
    addEdge(workerNode.id, aiNode.id, 'AI');
  }

  assignTopologicalLayout(nodes, edges);
  return normalizeAndValidateGraph(
    {
      name: `${workerName} (Cloudflare Workers)`,
      source: text,
      nodes,
      edges,
    },
    text
  );
}

function tryParsePrismaSchema(text: string): SafeExecutionGraph | null {
  if (!/\bdatasource\s+\w+\s*\{/.test(text) && !/\bmodel\s+[A-Z]\w*\s*\{/.test(text)) {
    return null;
  }

  const providerMatch = text.match(/provider\s*=\s*["']([^"']+)["']/);
  const dbProvider = providerMatch ? providerMatch[1] : 'Postgres';

  const modelBlocks = Array.from(text.matchAll(/\bmodel\s+([A-Z]\w*)\s*\{([\s\S]*?)\}/g));
  if (modelBlocks.length === 0) return null;

  const { nodes, edges, addUnique, addEdge } = createGraphBuilder();
  const apiNode = addUnique(makeNode('prisma_client', 'Prisma API Client', 'ORM', { typeHint: 'Microservice' }));
  const dbNode = addUnique(makeNode('prisma_db', `${dbProvider} DB`, 'SQL', { typeHint: 'Database' }));

  const modelNames = new Set(modelBlocks.slice(0, 12).map((m) => m[1]));
  for (const [_, modelName, body] of modelBlocks.slice(0, 12)) {
    const mNode = addUnique(makeNode(`model_${modelName}`, `Model: ${modelName}`, 'SQL', { typeHint: 'Control Plane' }));
    addEdge(apiNode.id, mNode.id, 'Prisma');
    addEdge(mNode.id, dbNode.id, 'SQL');

    for (const line of body.split(/\r?\n/)) {
      const relMatch = line.match(/^\s*\w+\s+([A-Z]\w*)(?:\[\]|\?)?\s+.*@relation/);
      if (relMatch && modelNames.has(relMatch[1]) && relMatch[1] !== modelName) {
        addEdge(mNode.id, `model_${relMatch[1].toLowerCase()}`, 'FK');
      }
    }
  }

  assignTopologicalLayout(nodes, edges);
  return normalizeAndValidateGraph(
    {
      name: `Prisma Schema (${dbProvider})`,
      source: text,
      nodes,
      edges,
    },
    text
  );
}

function tryParseStructuredJson(text: string): SafeExecutionGraph | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[') && !trimmed.startsWith('```')) {
    return null;
  }
  // Check wrangler.jsonc before generic JSON
  const wranglerGraph = tryParseWranglerConfig(trimmed);
  if (wranglerGraph) return wranglerGraph;

  try {
    const parsed = safeJsonParse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.nodes) && obj.nodes.length > 0 && typeof obj.nodes[0] === 'string') {
        const strNodes = (obj.nodes as unknown[]).filter((s): s is string => typeof s === 'string');
        const nodes = strNodes.map((s) => makeNode(s, s));
        const edges: SafeEdge[] = [];
        for (let i = 0; i < nodes.length - 1; i++) {
          edges.push({ from: nodes[i].id, to: nodes[i + 1].id, protocol: 'HTTP' });
        }
        assignTopologicalLayout(nodes, edges);
        return normalizeAndValidateGraph(
          {
            name: obj.architecture ?? obj.name ?? 'JSON Architecture',
            source: text,
            nodes,
            edges,
          },
          text
        );
      }
      if (Array.isArray(obj.nodes) && obj.nodes.length > 0) {
        return normalizeAndValidateGraph(obj, text);
      }
    }
    if (Array.isArray(parsed) && parsed.length > 0) {
      return normalizeAndValidateGraph({ nodes: parsed, edges: [] }, text);
    }
  } catch {
    return null;
  }
  return null;
}

function tryParseArrowOrMermaid(text: string): SafeExecutionGraph | null {
  const lines = text.split(/\r?\n/);
  const nodeMap = new Map<string, SafeNode>();
  const edges: SafeEdge[] = [];

  const arrowTokenRegex =
    /\s*(?:-->\|([^|]+)\||-\.->\|([^|]+)\||==>\|([^|]+)\||--([^->\r\n]+)--?>|-->|-\.->|==>|->)\s*/g;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (
      !line ||
      line.startsWith('%%') ||
      line.startsWith('//') ||
      /^(?:graph|flowchart|sequenceDiagram|classDiagram|subgraph|end\b)/i.test(line)
    ) {
      continue;
    }

    arrowTokenRegex.lastIndex = 0;
    const tokens: string[] = [];
    const protos: string[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = arrowTokenRegex.exec(line)) !== null) {
      tokens.push(line.slice(lastIndex, match.index));
      protos.push((match[1] || match[2] || match[3] || match[4] || 'HTTP').trim());
      lastIndex = arrowTokenRegex.lastIndex;
    }

    if (protos.length === 0) continue;
    tokens.push(line.slice(lastIndex));

    for (let i = 0; i < protos.length; i++) {
      const left = cleanMermaidToken(tokens[i] ?? '');
      const right = cleanMermaidToken(tokens[i + 1] ?? '');
      const proto = protos[i];
      if (!left.label || !right.label) continue;

      const fromNode = nodeMap.get(left.id) ?? makeNode(left.id, left.label, proto);
      const toNode = nodeMap.get(right.id) ?? makeNode(right.id, right.label, proto);
      nodeMap.set(left.id, fromNode);
      nodeMap.set(right.id, toNode);
      edges.push({ from: fromNode.id, to: toNode.id, protocol: proto });
    }
  }

  if (nodeMap.size === 0 || edges.length === 0) return null;

  const nodes = Array.from(nodeMap.values());
  assignTopologicalLayout(nodes, edges);
  return normalizeAndValidateGraph(
    {
      name: 'Flowchart Topology',
      source: text,
      nodes,
      edges,
    },
    text
  );
}

function tryParseStackTrace(text: string): SafeExecutionGraph | null {
  const lines = text.split(/\r?\n/);
  const frames: Array<{ fn: string; file: string; line: string }> = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];

    // Java: at com.pkg.OrderService.charge(OrderService.java:88)
    const javaMatch = rawLine.match(/^\s*at\s+([A-Za-z0-9_.$]+)\(([^():]+\.java):(\d+)\)/);
    if (javaMatch) {
      const parts = javaMatch[1].split('.');
      const fn = parts.slice(-2).join('.');
      frames.push({ fn, file: javaMatch[2], line: javaMatch[3] });
      continue;
    }

    // JS/TS: at chargeCard (payment.ts:88:12)
    const jsMatch = rawLine.match(/^\s*at\s+(?:async\s+)?([^\s(]+)\s*\(([^():]+):(\d+)/);
    if (jsMatch) {
      if (!jsMatch[2].startsWith('node:internal')) {
        frames.push({ fn: jsMatch[1], file: jsMatch[2], line: jsMatch[3] });
      }
      continue;
    }

    const jsAnonMatch = rawLine.match(/^\s*at\s+([^():\s]+):(\d+)/);
    if (jsAnonMatch && !jsAnonMatch[1].startsWith('node:internal')) {
      frames.push({ fn: jsAnonMatch[1], file: jsAnonMatch[1], line: jsAnonMatch[2] });
      continue;
    }

    // Python: File "orders.py", line 42, in create_order
    const pyMatch = rawLine.match(/^\s*File\s+"([^"]+)",\s+line\s+(\d+),\s+in\s+([^\s]+)/);
    if (pyMatch) {
      frames.push({ fn: pyMatch[3], file: pyMatch[1], line: pyMatch[2] });
      continue;
    }

    // Go: pkg.Func(...) followed on next line by /path/file.go:42
    const goFileMatch = rawLine.match(/^\s*([^\s:]+\.go):(\d+)/);
    if (goFileMatch && i > 0) {
      const prev = lines[i - 1].trim();
      const fnMatch = prev.match(/^([^\s(]+)\(/);
      const fn = fnMatch ? fnMatch[1].split('/').pop() || fnMatch[1] : goFileMatch[1];
      frames.push({ fn, file: goFileMatch[1], line: goFileMatch[2] });
      continue;
    }

    // Rust backtrace: at ./src/main.rs:42:9
    const rustMatch = rawLine.match(/^\s*at\s+([^\s:]+\.rs):(\d+)/);
    if (rustMatch) {
      const prev = i > 0 ? lines[i - 1].trim() : '';
      const fnMatch = prev.match(/^\d+:\s+([^\s]+)/);
      const fn = fnMatch ? fnMatch[1].split('::').slice(-2).join('::') : rustMatch[1];
      frames.push({ fn, file: rustMatch[1], line: rustMatch[2] });
    }
  }

  if (frames.length < 2) return null;

  const ordered = [...frames].reverse();
  const nodes: SafeNode[] = [];
  const edges: SafeEdge[] = [];
  const seen = new Set<string>();

  ordered.forEach((frame, idx) => {
    const isTopFailing = idx === ordered.length - 1;
    const cleanFile = frame.file.split(/[\\/]/).pop() || frame.file;
    const label = `${frame.fn} (${cleanFile})`;
    let id = `${frame.fn}_${idx}`.toLowerCase().replace(/[^a-z0-9_]+/g, '_');
    while (seen.has(id)) id += '_x';
    seen.add(id);

    const node = makeNode(id, label, 'RPC', {
      injectedLatency: isTopFailing ? 450 : 0,
      suggestedDiff: isTopFailing
        ? {
            remove: `await ${frame.fn}(payload); // failing at ${cleanFile}:${frame.line}`,
            add: `await withCircuitBreaker(() => withTimeout(${frame.fn}(payload), 1200), { retries: 2 });`,
            explanation: `Failing frame at ${cleanFile}:${frame.line} — wrap in bounded timeout + circuit breaker.`,
          }
        : undefined,
    });
    nodes.push(node);

    if (idx > 0) {
      edges.push({ from: nodes[idx - 1].id, to: node.id, protocol: 'Call' });
    }
  });

  if (/(pg\s+pool|postgres|sql|prisma)/i.test(text)) {
    const dbNode = makeNode('postgres_db', 'Postgres DB', 'SQL');
    nodes.push(dbNode);
    edges.push({ from: nodes[nodes.length - 2].id, to: dbNode.id, protocol: 'SQL' });
  }
  if (/kafka/i.test(text)) {
    const kNode = makeNode('kafka_queue', 'Kafka Queue', 'Kafka');
    nodes.push(kNode);
    edges.push({ from: nodes[Math.max(0, nodes.length - 3)].id, to: kNode.id, protocol: 'Kafka' });
  }

  assignTopologicalLayout(nodes, edges);
  return normalizeAndValidateGraph(
    {
      name: 'Stack Trace Execution Path',
      source: text,
      bottleneckHint: `Top failing frame "${ordered[ordered.length - 1].fn}" injected with +450ms fault latency.`,
      nodes,
      edges,
    },
    text
  );
}

function tryParseDockerCompose(text: string): SafeExecutionGraph | null {
  const servicesHeaderMatch = text.match(/^([ \t]*)services\s*:\s*$/m);
  if (!servicesHeaderMatch) return null;

  const baseIndent = servicesHeaderMatch[1].length;
  const lines = text.split(/\r?\n/);
  const serviceNames: string[] = [];
  const deps = new Map<string, string[]>();
  const serviceBlocks = new Map<string, string[]>();

  let inServices = false;
  let svcIndent: number | null = null;
  let currentService: string | null = null;
  let inDepListBlock = false;
  let depBlockIndent = 0;

  for (const line of lines) {
    if (!inServices) {
      if (/^[ \t]*services\s*:\s*$/.test(line)) {
        inServices = true;
      }
      continue;
    }

    if (!line.trim() || /^\s*#/.test(line)) continue;

    const indent = line.match(/^([ \t]*)/)?.[1].length ?? 0;
    if (indent <= baseIndent && /^[ \t]*[A-Za-z0-9_-]+\s*:/.test(line)) {
      break;
    }

    const keyMatch = line.match(/^[ \t]+([A-Za-z0-9_.-]+)\s*:\s*(?:#.*)?$/);
    if (svcIndent === null && keyMatch) {
      svcIndent = indent;
    }

    if (svcIndent !== null && indent === svcIndent && keyMatch) {
      currentService = keyMatch[1];
      serviceNames.push(currentService);
      deps.set(currentService, []);
      serviceBlocks.set(currentService, []);
      inDepListBlock = false;
      continue;
    }

    if (!currentService) continue;
    serviceBlocks.get(currentService)!.push(line);

    if (/^[ \t]+(?:depends_on|links)\s*:\s*(?:#.*)?$/.test(line)) {
      inDepListBlock = true;
      depBlockIndent = indent;
      continue;
    }

    if (inDepListBlock) {
      if (indent <= depBlockIndent) {
        inDepListBlock = false;
      } else {
        const listMatch = line.match(/^[ \t]+-\s*([A-Za-z0-9_.-]+)(?::[^\s]*)?/);
        const mapMatch =
          indent === depBlockIndent + 2
            ? line.match(/^[ \t]+([A-Za-z0-9_.-]+)\s*:/)
            : null;
        const depName = listMatch?.[1] || mapMatch?.[1];
        if (depName && depName !== 'condition' && depName !== 'restart') {
          deps.get(currentService)!.push(depName);
        }
      }
    }
  }

  if (serviceNames.length === 0) return null;

  const { nodes, edges, addUnique, addEdge } = createGraphBuilder();
  const idByService = new Map<string, string>();
  for (const svc of serviceNames) {
    const node = addUnique(makeNode(svc, svc, 'Docker'));
    idByService.set(svc, node.id);
  }

  for (const [svc, depList] of deps.entries()) {
    const fromId = idByService.get(svc);
    if (!fromId) continue;
    for (const d of depList) {
      const toId = idByService.get(d);
      if (toId && fromId !== toId) {
        addEdge(fromId, toId, 'TCP');
      }
    }
  }

  // Infer implicit env/proxy links if services exist without explicit depends_on edges
  for (const [svc, bodyLines] of serviceBlocks.entries()) {
    const fromId = idByService.get(svc)!;
    const body = bodyLines.join('\n').toLowerCase();
    for (const target of serviceNames) {
      if (target === svc) continue;
      const toId = idByService.get(target)!;
      if (
        body.includes(`${target.toLowerCase()}:`) ||
        body.includes(`//${target.toLowerCase()}`) ||
        body.includes(`_${target.toLowerCase()}`) ||
        (target.toLowerCase().includes('db') && /(postgres|database_url|mysql|mongo)/.test(body)) ||
        (target.toLowerCase().includes('redis') && /redis_url|redis_host/.test(body))
      ) {
        addEdge(fromId, toId, 'TCP');
      }
    }
  }

  // Link edge/proxy services to backend/frontend services when isolated
  const proxyServices = serviceNames.filter((s) => /(proxy|traefik|nginx|caddy|gateway)/i.test(s));
  const appTargets = serviceNames.filter((s) => /(backend|api|frontend|web|app|server)/i.test(s));
  for (const p of proxyServices) {
    const pId = idByService.get(p)!;
    for (const t of appTargets) {
      addEdge(pId, idByService.get(t)!, 'HTTP');
    }
  }

  assignTopologicalLayout(nodes, edges);
  return normalizeAndValidateGraph(
    {
      name: 'Docker Compose Topology',
      source: text,
      nodes,
      edges,
    },
    text
  );
}

function tryParseSourceCode(text: string): SafeExecutionGraph | null {
  const hasCodeSignals =
    /(app\.(get|post|put|delete)|router\.(get|post|put|delete)|@app\.(get|post|route)|@router\.|APIRouter|urlpatterns|http\.HandleFunc|(?:gin|echo|fiber|chi)\.|@RestController|@RequestMapping|@(?:Get|Post|Put|Delete)Mapping|RestTemplate|WebClient|FeignClient|RedisTemplate|KafkaTemplate|JdbcTemplate|JpaRepository|axum::Router|actix_web|#\[(?:get|post|put|delete)|reqwest::|sqlx::|tokio_postgres|fetch\(|axios\.|httpx\.|requests\.|redis\.|kafka(?:js|Template|Client|Producer|Consumer|Listener|Adapter|\.)|prisma\.|db\.query|CREATE\s+TABLE|SELECT\s+|INSERT\s+|sqlalchemy|Pool\()/i.test(
      text
    );
  if (!hasCodeSignals) return null;

  const { nodes, edges, addUnique, addEdge } = createGraphBuilder();
  const clientNode = addUnique(makeNode('client', 'Client App', 'HTTPS'));

  // Route detection across TS/JS, Python, Go, Java, Rust
  const routeMatch =
    text.match(/(?:app|router|r|e)\.(?:get|post|put|delete|GET|POST|PUT|DELETE)\s*\(\s*['"`]([^'"`]+)['"`]/i) ||
    text.match(/@(?:Get|Post|Put|Delete|Request)Mapping\s*\(\s*(?:value\s*=\s*)?['"`]([^'"`]+)['"`]/i) ||
    text.match(/#\[(?:get|post|put|delete)\s*\(\s*["']([^"']+)["']\s*\)\]/i) ||
    text.match(/\.route\s*\(\s*["']([^"']+)["']/i);

  let stackName = 'API Handler';
  let stackProto = 'HTTP';
  if (/@RestController|@RequestMapping|@(?:Get|Post)Mapping|SpringBootApplication/.test(text)) {
    stackName = 'Spring Boot API';
  } else if (/axum::|actix_web|rocket::|#\[(?:get|post)/.test(text)) {
    stackName = 'Rust API';
  } else if (/http\.HandleFunc|\b(?:gin|echo|fiber|chi)\./.test(text)) {
    stackName = 'Go API';
  } else if (/@app\.|APIRouter|FastAPI|urlpatterns/.test(text)) {
    stackName = 'Python API';
  }

  const apiLabel = routeMatch ? `${stackName} (${routeMatch[1]})` : stackName;
  const apiNode = addUnique(makeNode('api_handler', apiLabel, stackProto, { typeHint: 'Gateway' }));
  addEdge(clientNode.id, apiNode.id, 'HTTPS');

  if (/\b(jwt\.|verifyToken|oauth|auth|passport|@PreAuthorize|SecurityFilterChain|jsonwebtoken)\b/i.test(text)) {
    const authNode = addUnique(makeNode('auth_service', 'Auth Service', 'JWT'));
    addEdge(apiNode.id, authNode.id, 'JWT');
  }

  const outboundMatches = Array.from(
    text.matchAll(
      /(?:fetch|axios\.(?:get|post|put|delete)|httpx\.(?:get|post)|requests\.(?:get|post)|http\.(?:Get|Post)|reqwest::(?:get|Client)|restTemplate\.(?:getForObject|postForObject))\s*\(\s*['"`](https?:\/\/[^'"`\s]+|\/[^'"`\s]+)['"`]/gi
    )
  );
  if (outboundMatches.length > 0) {
    outboundMatches.slice(0, 3).forEach((m, idx) => {
      // A full URL keeps only its host: `https://api.stripe.com/v1/charges` labels the node
      // `api.stripe.com`. Matching the whole path first is what lets a URL with a path be seen
      // at all; path-only targets such as `/v1/charges` stay verbatim.
      const target = /^https?:\/\//i.test(m[1])
        ? m[1].replace(/^https?:\/\//i, '').split(/[/?#]/)[0]
        : m[1];
      const extNode = addUnique(makeNode(`upstream_${idx + 1}`, target, 'REST', { typeHint: 'External API' }));
      addEdge(apiNode.id, extNode.id, 'HTTPS');
    });
  } else if (/(fetch\(|axios\.|httpx\.|requests\.|RestTemplate|WebClient|FeignClient|reqwest::|http\.Get|http\.Post)/i.test(text)) {
    const extNode = addUnique(makeNode('upstream_api', 'Upstream Service', 'HTTPS', { typeHint: 'External API' }));
    addEdge(apiNode.id, extNode.id, 'HTTPS');
  }

  if (/(redis|ioredis|memcache|RedisTemplate|Jedis|go-redis)/i.test(text)) {
    const cacheNode = addUnique(makeNode('redis_cache', 'Redis Cache', 'RESP'));
    addEdge(apiNode.id, cacheNode.id, 'RESP');
  }

  if (/(kafka|amqp|rabbitmq|sqs|pubsub|bullmq|KafkaTemplate|@KafkaListener|RabbitTemplate|rdkafka|lapin|sarama)/i.test(text)) {
    const queueNode = addUnique(makeNode('event_queue', 'Event Queue', 'Kafka'));
    addEdge(apiNode.id, queueNode.id, 'Kafka');
  }

  if (/(prisma\.|db\.query|Pool\(|CREATE\s+TABLE|SELECT\s+|INSERT\s+|UPDATE\s+|sqlalchemy|mongoose|postgres|mysql|sqlite|JdbcTemplate|JpaRepository|EntityManager|sqlx::|diesel::|tokio_postgres|pgx|gorm)/i.test(text)) {
    const dbNode = addUnique(makeNode('database', 'Database', 'SQL'));
    const queueNode = nodes.find((n) => n.id === 'event_queue');
    addEdge(queueNode ? queueNode.id : apiNode.id, dbNode.id, 'SQL');
  }

  if (nodes.length < 2) return null;
  assignTopologicalLayout(nodes, edges);
  return normalizeAndValidateGraph(
    {
      name: `${stackName} Topology`,
      source: text,
      nodes,
      edges,
    },
    text
  );
}

function tryParseRepoDigest(text: string): SafeExecutionGraph | null {
  const repoMatch = text.match(/^Repository:\s*([^\r\n]+)/m);
  if (!repoMatch) return null;
  const repoName = repoMatch[1].trim();

  // Check embedded wrangler config, prisma schema, or docker-compose
  const wranglerGraph = tryParseWranglerConfig(text);
  if (wranglerGraph) {
    wranglerGraph.name = `${repoName} (Workers)`;
    return wranglerGraph;
  }

  const composeIdx = text.indexOf('services:');
  if (composeIdx !== -1) {
    const composeGraph = tryParseDockerCompose(text.slice(composeIdx));
    if (composeGraph && composeGraph.nodes.length >= 2) {
      composeGraph.name = `${repoName} Topology`;
      composeGraph.source = text;

      // Include frontend tier if repo digest also shows a frontend package/folder omitted from compose.yml
      const hasFrontendPkg =
        /---\s*frontend\/package\.json\s*---/i.test(text) ||
        /\bFolders:[^\n]*\bfrontend\//i.test(text);
      const hasFrontendNode = composeGraph.nodes.some((n) =>
        /(frontend|web|client|ui)/i.test(n.id)
      );
      if (hasFrontendPkg && !hasFrontendNode) {
        const feNode = makeNode('frontend', 'frontend', 'HTTPS', { typeHint: 'Client' });
        composeGraph.nodes.unshift(feNode);
        const target =
          composeGraph.nodes.find((n) => /(proxy|traefik|nginx|gateway)/i.test(n.id)) ??
          composeGraph.nodes.find((n) => /(backend|api|server)/i.test(n.id));
        if (target) {
          composeGraph.edges.unshift({ from: feNode.id, to: target.id, protocol: 'HTTPS' });
        }
        assignTopologicalLayout(composeGraph.nodes, composeGraph.edges);
      }

      return composeGraph;
    }
  }

  const prismaGraph = tryParsePrismaSchema(text);
  if (prismaGraph) {
    prismaGraph.name = `${repoName} (Prisma)`;
    return prismaGraph;
  }

  const lower = text.toLowerCase();
  const { nodes, edges, addUnique, addEdge } = createGraphBuilder();

  const hasFrontend = /\b(react|next|vue|svelte|vite|frontend|client|browser|tailwind)\b/.test(lower) ||
    /(^|\n)\s*frontend\//m.test(lower);
  const hasGateway = /\b(traefik|nginx|caddy|gateway|ingress|wrangler|cloudflare|workers\.dev|reverse-proxy)\b/.test(lower) ||
    /(^|\n)\s*(gateway|proxy)\//m.test(lower);

  const clientNode = addUnique(
    makeNode('client', hasFrontend ? 'Web Frontend' : 'HTTP Client', 'HTTPS')
  );

  let entryNode = clientNode;
  if (hasGateway) {
    const gwNode = addUnique(makeNode('gateway', 'Edge / Reverse Proxy', 'HTTPS'));
    addEdge(clientNode.id, gwNode.id, 'HTTPS');
    entryNode = gwNode;
  }

  let apiLabel = `${repoName.split('/').pop() || 'App'} API`;
  let apiProto = 'HTTP';
  if (/fastapi/.test(lower)) {
    apiLabel = 'FastAPI Backend';
    apiProto = 'ASGI';
  } else if (/express/.test(lower)) {
    apiLabel = 'Express Server';
    apiProto = 'HTTP';
  } else if (/hono/.test(lower)) {
    apiLabel = 'Hono Worker';
    apiProto = 'HTTP/3';
  } else if (/django/.test(lower)) {
    apiLabel = 'Django App';
    apiProto = 'WSGI';
  } else if (/flask/.test(lower)) {
    apiLabel = 'Flask API';
    apiProto = 'HTTP';
  } else if (/nest/.test(lower)) {
    apiLabel = 'NestJS API';
    apiProto = 'HTTP';
  } else if (/spring-boot|springframework/.test(lower)) {
    apiLabel = 'Spring Boot API';
    apiProto = 'HTTP';
  } else if (/axum|actix-web|rocket/.test(lower)) {
    apiLabel = 'Rust Web API';
    apiProto = 'HTTP';
  } else if (/gin-gonic|gofiber|labstack\/echo/.test(lower)) {
    apiLabel = 'Go Web API';
    apiProto = 'HTTP';
  }

  const apiNode = addUnique(makeNode('api_service', apiLabel, apiProto));
  addEdge(entryNode.id, apiNode.id, apiProto);

  if (/\b(zustand|redux|pinia|mobx|recoil|jotai|zod)\b/.test(lower)) {
    const storeNode = addUnique(makeNode('state_store', 'Client State & Schema', 'State'));
    addEdge(clientNode.id, storeNode.id, 'State');
  }

  if (/\b(elkjs|three|webgl|simulator|k-map|oscilloscope)\b/.test(lower)) {
    const engineNode = addUnique(makeNode('compute_engine', 'Simulation / Layout Engine', 'Worker'));
    addEdge(apiNode.id, engineNode.id, 'RPC');
  }

  if (/\b(jwt|oauth|auth|auth0|passport|pyjwt|passlib|clerk)\b/.test(lower)) {
    const authNode = addUnique(makeNode('auth_service', 'Auth & JWT', 'JWT'));
    addEdge(apiNode.id, authNode.id, 'JWT');
  }

  if (/(redis|ioredis|memcache)/.test(lower)) {
    const cacheNode = addUnique(makeNode('redis_cache', 'Redis Cache', 'RESP'));
    addEdge(apiNode.id, cacheNode.id, 'RESP');
  }

  if (/(kafka|celery|bullmq|amqplib|rabbitmq|sqs|nats|rdkafka)/.test(lower) || /(^|\n)\s*workers?\//m.test(lower)) {
    const qNode = addUnique(makeNode('task_queue', 'Task / Event Queue', 'AMQP'));
    addEdge(apiNode.id, qNode.id, 'TCP');
  }

  if (/(postgres|psycopg|sqlmodel|sqlalchemy|prisma|mysql|mongo|mongoose|sqlite|d1|sqlx)/.test(lower)) {
    const dbLabel = /mongo/.test(lower)
      ? 'MongoDB'
      : /mysql/.test(lower)
        ? 'MySQL DB'
        : /sqlite|\bd1\b/.test(lower)
          ? 'SQLite / D1'
          : 'Postgres DB';
    const dbNode = addUnique(makeNode('database', dbLabel, 'SQL'));
    const qNode = nodes.find((n) => n.id === 'task_queue');
    addEdge(apiNode.id, dbNode.id, 'SQL');
    if (qNode) addEdge(qNode.id, dbNode.id, 'SQL');
  }

  assignTopologicalLayout(nodes, edges);
  return normalizeAndValidateGraph(
    {
      name: `${repoName} Architecture`,
      source: text,
      nodes,
      edges,
    },
    text
  );
}

function parsePlainEnglishFallback(text: string): SafeExecutionGraph {
  const { nodes, edges, addUnique, addEdge } = createGraphBuilder();

  const clauses = text
    .split(/\b(?:calls|sends to|forwards to|routes to|proxies to|writes to|reads from|publishes to|subscribes to|connects to|stores in|queries|into|then|via)\b|[,;\n]+/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  const candidates: string[] = [];
  for (const clause of clauses) {
    const techMatch = clause.match(
      /\b([A-Z][a-zA-Z0-9-]*(?:\s+[A-Z0-9][a-zA-Z0-9-]*){0,2}|redis|postgres|postgresql|mysql|mongodb|kafka|rabbitmq|nginx|traefik|gateway|client|worker|database|cache|api|auth|scheduler)\b/gi
    );
    if (techMatch && techMatch.length > 0) {
      for (const term of techMatch) {
        const cleaned = term.trim();
        if (cleaned.length >= 2 && !/^(the|and|with|from|for|that|this|into|a|an|to|on|in|by)$/i.test(cleaned)) {
          candidates.push(cleaned);
        }
      }
    }
  }

  const uniqueLabels: string[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    const key = c.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      uniqueLabels.push(c);
    }
    if (uniqueLabels.length >= 12) break;
  }

  if (uniqueLabels.length === 0) {
    uniqueLabels.push('Client', 'API Gateway', 'Core Service', 'Database');
  }

  uniqueLabels.forEach((label) => {
    addUnique(makeNode(label, label));
  });

  for (let i = 0; i < nodes.length - 1; i++) {
    addEdge(nodes[i].id, nodes[i + 1].id, 'HTTP');
  }

  assignTopologicalLayout(nodes, edges);
  return normalizeAndValidateGraph(
    {
      name: 'Inferred Architecture',
      source: text,
      nodes,
      edges,
    },
    text
  );
}

export function parseInputOffline(rawInput: string): SafeExecutionGraph {
  const cleanedInput = redactSecrets(String(rawInput ?? '')).trim();
  if (!cleanedInput) {
    throw new Error('Please paste architecture text, JSON, code, or a stack trace first.');
  }

  // 0. Check registered parser adapter plugins
  for (const adapter of getRegisteredParserAdapters()) {
    if (adapter.match(cleanedInput)) {
      const result = adapter.parse(cleanedInput);
      if (result) return normalizeAndValidateGraph(result, cleanedInput);
    }
  }

  // Case A: Structured JSON & Wrangler JSONC
  const jsonGraph = tryParseStructuredJson(cleanedInput);
  if (jsonGraph) return jsonGraph;

  // Case B: Arrow / Mermaid syntax
  const arrowGraph = tryParseArrowOrMermaid(cleanedInput);
  if (arrowGraph) return arrowGraph;

  // Case C: Stack traces (JS/TS, Python, Java, Go, Rust)
  const stackGraph = tryParseStackTrace(cleanedInput);
  if (stackGraph) return stackGraph;

  // Case D0: GitHub Repo Digest
  const repoGraph = tryParseRepoDigest(cleanedInput);
  if (repoGraph) return repoGraph;

  // Case D1: Wrangler TOML / JSONC
  const wranglerGraph = tryParseWranglerConfig(cleanedInput);
  if (wranglerGraph) return wranglerGraph;

  // Case D2: Prisma Schema
  const prismaGraph = tryParsePrismaSchema(cleanedInput);
  if (prismaGraph) return prismaGraph;

  // Case D3: Docker Compose YAML
  const composeGraph = tryParseDockerCompose(cleanedInput);
  if (composeGraph) return composeGraph;

  // Case D4: Multi-stack Source Code (TS/JS/Python/Go/Java/Rust/SQL)
  const codeGraph = tryParseSourceCode(cleanedInput);
  if (codeGraph) return codeGraph;

  // Case E: Plain English / unstructured fallback
  return parsePlainEnglishFallback(cleanedInput);
}
