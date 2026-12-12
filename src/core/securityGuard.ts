import DOMPurify from 'dompurify';
import { applyRegisteredNodeTypeDefaults } from './pluginRegistry';
import {
  GLASS_PALETTE,
  ICON_PATHS,
  ROLE_TO_GLASS,
  getDefaultSuggestedDiff,
} from './presets';
import type {
  GlassKey,
  IconKey,
  SafeEdge,
  SafeExecutionGraph,
  SafeNode,
  SuggestedDiff,
} from './types';

const SECRET_REGEX =
  /\b(hf_[A-Za-z0-9]{10,}|adp_[A-Za-z0-9_-]{10,}|pt_live_[A-Za-z0-9_-]{10,}|gsk_[A-Za-z0-9]{10,}|sk-[A-Za-z0-9_-]{10,}|AIza[A-Za-z0-9_-]{10,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/g;

const BEARER_REGEX = /\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi;

const JWT_REGEX = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

// env/compose style assignments, e.g. POSTGRES_PASSWORD=hunter2
// Keys are matched uppercase-only (the env convention) and then filtered by hint word,
// so ordinary code such as `const token = getToken()` is left untouched.
const ENV_ASSIGNMENT_REGEX =
  /\b([A-Z][A-Z0-9_]{2,})\s*([:=])\s*("[^"\n]*"|'[^'\n]*'|[^\s,;#]+)/g;

const SECRET_KEY_HINTS =
  /(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|PRIVATE_KEY|ACCESS_KEY|CREDENTIAL)/;

const NON_SECRET_VALUES = new Set([
  'string',
  'number',
  'boolean',
  'any',
  'unknown',
  'object',
  'null',
  'undefined',
  'true',
  'false',
]);

const ALLOWED_PUBLIC_HOSTS = new Set([

  'github.com',
  'api.github.com',
  'raw.githubusercontent.com',
  'r.jina.ai',
]);

const VALID_GLASS_KEYS = new Set<GlassKey>(Object.keys(GLASS_PALETTE) as GlassKey[]);
const VALID_ICON_KEYS = new Set<IconKey>(Object.keys(ICON_PATHS) as IconKey[]);

export function redactSecrets(text: string): string {
  return String(text ?? '')
    .replace(BEARER_REGEX, 'Bearer [REDACTED_KEY]')
    .replace(SECRET_REGEX, '[REDACTED_KEY]')
    .replace(JWT_REGEX, '[REDACTED_KEY]')
    .replace(
      ENV_ASSIGNMENT_REGEX,
      (match: string, key: string, separator: string, value: string) => {
        if (!SECRET_KEY_HINTS.test(key)) return match;
        const bare = value.replace(/^['"]|['"]$/g, '').trim();
        if (bare.length < 6) return match;
        if (NON_SECRET_VALUES.has(bare.toLowerCase())) return match;
        if (/^(?:\$\{|\$[A-Za-z_]|process\.env\.|<)/.test(bare)) return match;
        return `${key}${separator}[REDACTED_KEY]`;
      }
    );
}

export function sanitizeLabel(raw: unknown, fallback: string, maxLen = 44): string {
  const input = String(raw ?? '');
  const stripped =
    typeof DOMPurify?.sanitize === 'function'
      ? DOMPurify.sanitize(input, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] })
      : input
          .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
          .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
          .replace(/<[^>]*>/g, '');
  const cleaned = stripped.replace(/\s+/g, ' ').trim();
  const safe = cleaned || fallback;
  return safe.length > maxLen ? `${safe.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…` : safe;
}

export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripDangerousKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripDangerousKeys);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = stripDangerousKeys(v);
    }
    return out;
  }
  return value;
}

function extractOutermostJson(rawText: string): string {
  const stripped = rawText
    .trim()
    .replace(/^```(?:json|JSON)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (stripped.startsWith('{') || stripped.startsWith('[')) {
    try {
      JSON.parse(stripped);
      return stripped;
    } catch {
      // Fall through to balanced scan if trailing commentary exists
    }
  }

  const firstObj = stripped.indexOf('{');
  const firstArr = stripped.indexOf('[');
  let start = -1;
  if (firstObj !== -1 && firstArr !== -1) start = Math.min(firstObj, firstArr);
  else start = Math.max(firstObj, firstArr);

  if (start === -1) return stripped;

  const openChar = stripped[start];
  const closeChar = openChar === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < stripped.length; i++) {
    const ch = stripped[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return stripped.slice(start, i + 1);
      }
    }
  }

  return stripped.slice(start);
}

export function safeJsonParse(rawText: string): unknown {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('Empty JSON input.');
  }
  const candidate = extractOutermostJson(rawText);
  const parsed: unknown = JSON.parse(candidate);
  return stripDangerousKeys(parsed);
}

export function validatePublicUrl(rawUrl: string): URL {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    throw new Error('Please enter a valid HTTPS URL.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_PUBLIC_HOSTS.has(host)) {
    throw new Error(`Host "${host}" is not on the allowlist (github.com, api.github.com, raw.githubusercontent.com, r.jina.ai).`);
  }
  return parsed;
}

export function inferGlassAndIcon(typeRaw: string, labelRaw: string): { glass: GlassKey; icon: IconKey; type: string } {
  const combined = `${typeRaw} ${labelRaw}`.toLowerCase();

  if (/(db|postgres|mysql|mongo|sqlite|dynamo|ledger|sql|prisma)/.test(combined)) {
    return { glass: 'SoftDustyRose', icon: 'db', type: typeRaw || 'Database' };
  }
  if (/(redis|memcache|cache)/.test(combined)) {
    return { glass: 'SoftSeafoam', icon: 'queue', type: typeRaw || 'Cache' };
  }
  if (/(kafka|rabbit|sqs|sns|amqp|queue|broker|event|stream|pubsub)/.test(combined)) {
    return { glass: 'SoftSeafoam', icon: 'queue', type: typeRaw || 'Broker' };
  }
  if (/(auth|jwt|oauth|token|iam|rbac|security|middleware|limiter)/.test(combined)) {
    return { glass: 'SoftLavender', icon: 'lock', type: typeRaw || 'Middleware' };
  }
  if (/(gateway|proxy|nginx|envoy|ingress|lb|load balancer|router|cdn|edge)/.test(combined)) {
    return { glass: 'SoftPeriwinkle', icon: 'gateway', type: typeRaw || 'Gateway' };
  }
  if (/(client|user|browser|frontend|web|mobile|ui)/.test(combined)) {
    return { glass: 'SoftMint', icon: 'user', type: typeRaw || 'Client' };
  }
  if (/(bank|stripe|external|webhook|third|vendor|partner|npci|paypal)/.test(combined)) {
    return { glass: 'SoftButter', icon: 'bank', type: typeRaw || 'External API' };
  }
  if (/(payment|card|billing|checkout|order)/.test(combined)) {
    return { glass: 'SoftCoral', icon: 'card', type: typeRaw || 'Microservice' };
  }
  if (/(cpu|worker|scheduler|kernel|compute|lambda|job|cron)/.test(combined)) {
    return { glass: 'SoftCoral', icon: 'cpu', type: typeRaw || 'Compute' };
  }

  const matchedGlass = ROLE_TO_GLASS[typeRaw];
  if (matchedGlass) {
    const key = (Object.entries(GLASS_PALETTE).find(([, val]) => val === matchedGlass)?.[0] ??
      'SoftPeriwinkle') as GlassKey;
    return { glass: key, icon: 'cpu', type: typeRaw || 'Service' };
  }

  return { glass: 'SoftPeriwinkle', icon: 'cpu', type: typeRaw || 'Service' };
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function hasValidPos(pos: unknown): pos is [number, number, number] {
  return (
    Array.isArray(pos) &&
    pos.length === 3 &&
    pos.every((v) => typeof v === 'number' && Number.isFinite(v))
  );
}

/**
 * Deterministic layered topological [x, 0, z] layout.
 * Safely breaks cycles by capping depth and tracking recursion path so cyclic graphs never hang.
 */
export function assignTopologicalLayout(nodes: SafeNode[], edges: SafeEdge[]): void {
  if (nodes.length === 0) return;
  if (nodes.length === 1) {
    nodes[0].pos = [0, 0, 0];
    return;
  }

  const adj = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const n of nodes) {
    adj.set(n.id, []);
    inDeg.set(n.id, 0);
  }
  for (const e of edges) {
    if (e.from !== e.to && adj.has(e.from) && adj.has(e.to)) {
      adj.get(e.from)!.push(e.to);
      inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
    }
  }

  const layers = new Map<string, number>();
  const entryIds = nodes.filter((n) => (inDeg.get(n.id) ?? 0) === 0).map((n) => n.id);
  const seeds = entryIds.length > 0 ? entryIds : [nodes[0].id];

  for (const seed of seeds) {
    if (!layers.has(seed)) layers.set(seed, 0);
  }

  // Kahn-inspired + cycle-safe longest-path relaxation (max |V|-1 passes)
  const queue: Array<{ id: string; depth: number; trail: Set<string> }> = seeds.map((id) => ({
    id,
    depth: 0,
    trail: new Set([id]),
  }));

  while (queue.length > 0) {
    const { id, depth, trail } = queue.shift()!;
    const neighbors = adj.get(id) ?? [];
    for (const next of neighbors) {
      if (trail.has(next)) continue; // break cycle
      const nextDepth = Math.min(nodes.length - 1, depth + 1);
      const prevDepth = layers.get(next);
      if (prevDepth === undefined || nextDepth > prevDepth) {
        layers.set(next, nextDepth);
        const nextTrail = new Set(trail);
        nextTrail.add(next);
        queue.push({ id: next, depth: nextDepth, trail: nextTrail });
      }
    }
  }

  // Assign any disconnected components
  for (const n of nodes) {
    if (!layers.has(n.id)) {
      layers.set(n.id, 0);
    }
  }

  // Group nodes by layer
  const byLayer = new Map<number, SafeNode[]>();
  let maxLayer = 0;
  for (const n of nodes) {
    const l = layers.get(n.id) ?? 0;
    if (l > maxLayer) maxLayer = l;
    if (!byLayer.has(l)) byLayer.set(l, []);
    byLayer.get(l)!.push(n);
  }

  const sortedLayers = Array.from(byLayer.keys()).sort((a, b) => a - b);
  const layerCount = sortedLayers.length;

  sortedLayers.forEach((layerIdx, li) => {
    const group = byLayer.get(layerIdx)!;
    const x = layerCount === 1 ? 0 : -4.2 + (li / (layerCount - 1)) * 8.4;
    const count = group.length;

    group.forEach((node, ni) => {
      const z = count === 1 ? 0 : -3.0 + (ni / (count - 1)) * 6.0;
      node.pos = [Number(x.toFixed(2)), 0, Number(z.toFixed(2))];
    });
  });
}

function sanitizeSuggestedDiff(raw: unknown, nodeMeta: Pick<SafeNode, 'label' | 'type' | 'protocol'>): SuggestedDiff {
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const rem = sanitizeLabel(obj.remove, '', 180);
    const add = sanitizeLabel(obj.add, '', 180);
    const exp = sanitizeLabel(obj.explanation, '', 220);
    if (rem && add) {
      return {
        remove: redactSecrets(rem),
        add: redactSecrets(add),
        ...(exp ? { explanation: redactSecrets(exp) } : {}),
      };
    }
  }
  return getDefaultSuggestedDiff(nodeMeta);
}

export function normalizeAndValidateGraph(raw: unknown, fallbackSource = ''): SafeExecutionGraph {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawNodes = Array.isArray(input.nodes) ? input.nodes : [];
  const rawEdges = Array.isArray(input.edges) ? input.edges : [];

  const usedIds = new Set<string>();
  const idAliases = new Map<string, string>();
  const nodes: SafeNode[] = [];
  let missingAnyPos = false;

  for (let i = 0; i < Math.min(rawNodes.length, 36); i++) {
    const item = rawNodes[i];
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;

    const rawLabel = sanitizeLabel(r.label ?? r.name ?? r.id, `Service ${i + 1}`, 44);
    const baseIdRaw = sanitizeLabel(r.id ?? rawLabel, `node_${i + 1}`, 36)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || `node_${i + 1}`;

    let uniqueId = baseIdRaw;
    let suffix = 2;
    while (usedIds.has(uniqueId)) {
      uniqueId = `${baseIdRaw}_${suffix++}`;
    }
    usedIds.add(uniqueId);

    if (typeof r.id === 'string' && !idAliases.has(r.id)) {
      idAliases.set(r.id, uniqueId);
    }
    idAliases.set(rawLabel, uniqueId);

    const rawType = sanitizeLabel(r.type ?? r.role, 'Service', 28);
    const inferred = inferGlassAndIcon(rawType, rawLabel);

    const glassCandidate = typeof r.glass === 'string' ? (r.glass as GlassKey) : inferred.glass;
    const glass: GlassKey = VALID_GLASS_KEYS.has(glassCandidate) ? glassCandidate : inferred.glass;

    const iconCandidate = typeof r.icon === 'string' ? (r.icon as IconKey) : inferred.icon;
    const icon: IconKey = VALID_ICON_KEYS.has(iconCandidate) ? iconCandidate : inferred.icon;

    const protocol = sanitizeLabel(r.protocol, 'HTTP', 20);
    const baseNum = Number(r.baseLatency);
    const baseLatency = Number.isFinite(baseNum) ? Math.round(clamp(baseNum, 1, 10000)) : 18;

    const injNum = Number(r.injectedLatency);
    const injectedLatency = Number.isFinite(injNum) ? Math.round(clamp(injNum, 0, 2000)) : 0;

    const maxRpsNum = Number(r.maxRps);
    const maxRps = Number.isFinite(maxRpsNum) && maxRpsNum > 0 ? Math.round(clamp(maxRpsNum, 100, 50000)) : 2500;

    let pos: [number, number, number];
    if (hasValidPos(r.pos)) {
      pos = [
        Number(clamp(r.pos[0], -8, 8).toFixed(2)),
        Number(clamp(r.pos[1], -4, 4).toFixed(2)),
        Number(clamp(r.pos[2], -6, 6).toFixed(2)),
      ];
    } else {
      missingAnyPos = true;
      pos = [0, 0, 0];
    }

    const suggestedDiff = sanitizeSuggestedDiff(r.suggestedDiff, {
      label: rawLabel,
      type: inferred.type,
      protocol,
    });

    const baseNode: SafeNode = {
      id: uniqueId,
      label: rawLabel,
      type: inferred.type,
      glass,
      icon,
      protocol,
      baseLatency,
      maxRps,
      pos,
      injectedLatency,
      crashed: Boolean(r.crashed),
      circuitBreaker: Boolean(r.circuitBreaker),
      suggestedDiff,
    };

    nodes.push(applyRegisteredNodeTypeDefaults(baseNode));
  }

  if (nodes.length === 0) {
    throw new Error('No valid service nodes found in input.');
  }

  const nodeIdSet = new Set(nodes.map((n) => n.id));
  const edgeDedup = new Set<string>();
  const edges: SafeEdge[] = [];

  for (let i = 0; i < rawEdges.length && edges.length < 72; i++) {
    const item = rawEdges[i];
    if (!item || typeof item !== 'object') continue;
    const e = item as Record<string, unknown>;
    const rawFrom = String(e.from ?? e.source ?? '').trim();
    const rawTo = String(e.to ?? e.target ?? '').trim();

    const from = nodeIdSet.has(rawFrom) ? rawFrom : idAliases.get(rawFrom);
    const to = nodeIdSet.has(rawTo) ? rawTo : idAliases.get(rawTo);
    if (!from || !to || from === to) continue;

    const protocol = sanitizeLabel(e.protocol ?? e.label, 'HTTP', 24);
    const dedupKey = `${from}->${to}:${protocol}`;
    if (edgeDedup.has(dedupKey)) continue;
    edgeDedup.add(dedupKey);

    edges.push({ from, to, protocol });
  }

  if (missingAnyPos) {
    assignTopologicalLayout(nodes, edges);
  }

  const name = sanitizeLabel(input.name ?? input.architecture, 'Extracted Architecture', 56);
  const rawSource = typeof input.source === 'string' && input.source.trim() ? input.source : fallbackSource;
  const source = redactSecrets(rawSource).slice(0, 12000);
  const circularWarning =
    typeof input.circularWarning === 'string' && input.circularWarning.trim()
      ? sanitizeLabel(input.circularWarning, '', 140)
      : null;
  const bottleneckHint = sanitizeLabel(
    input.bottleneckHint,
    `Analyzed ${nodes.length} services and ${edges.length} connections.`,
    160
  );

  return {
    name,
    source,
    circularWarning,
    bottleneckHint,
    nodes,
    edges,
  };
}
