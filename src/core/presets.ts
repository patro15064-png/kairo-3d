import type {
  AppearanceConfig,
  GlassKey,
  GlassPaletteEntry,
  IconKey,
  MaterialPreset,
  MaterialPresetKey,
  NodeVisualStyle,
  SafeEdge,
  SafeNode,
  SuggestedDiff,
} from './types';

export const GLASS_PALETTE: Record<GlassKey, GlassPaletteEntry> = {
  SoftMint:       { bodyHex: 0x0e1824, tintHex: 0x88d8b0, edgeHex: 0xa7f3d0, lightHex: 0x88d8b0, css: '#88d8b0', glow: 'rgba(136, 216, 176, 0.16)' },
  SoftPeriwinkle: { bodyHex: 0x0e1524, tintHex: 0x93c5fd, edgeHex: 0xbfdbfe, lightHex: 0x93c5fd, css: '#93c5fd', glow: 'rgba(147, 197, 253, 0.18)' },
  SoftLavender:   { bodyHex: 0x151226, tintHex: 0xd0b3e6, edgeHex: 0xe9d5ff, lightHex: 0xd0b3e6, css: '#d0b3e6', glow: 'rgba(208, 179, 230, 0.18)' },
  SoftCoral:      { bodyHex: 0x1c1218, tintHex: 0xf3a696, edgeHex: 0xfecdd3, lightHex: 0xf3a696, css: '#f3a696', glow: 'rgba(243, 166, 150, 0.16)' },
  SoftButter:     { bodyHex: 0x1b170e, tintHex: 0xf7d37d, edgeHex: 0xfef08a, lightHex: 0xf7d37d, css: '#f7d37d', glow: 'rgba(247, 211, 125, 0.16)' },
  SoftSeafoam:    { bodyHex: 0x0d1920, tintHex: 0x8cd3d5, edgeHex: 0xa5f3fc, lightHex: 0x8cd3d5, css: '#8cd3d5', glow: 'rgba(140, 211, 213, 0.16)' },
  SoftDustyRose:  { bodyHex: 0x0e1524, tintHex: 0x93c5fd, edgeHex: 0xc7d2fe, lightHex: 0x93c5fd, css: '#a3bce9', glow: 'rgba(163, 188, 233, 0.18)' },
};

export const ROLE_TO_GLASS: Record<string, GlassPaletteEntry> = {
  Client:          GLASS_PALETTE.SoftMint,
  Edge:            GLASS_PALETTE.SoftMint,
  Gateway:         GLASS_PALETTE.SoftPeriwinkle,
  'Load Balancer': GLASS_PALETTE.SoftPeriwinkle,
  Middleware:      GLASS_PALETTE.SoftLavender,
  Microservice:    GLASS_PALETTE.SoftCoral,
  Backend:         GLASS_PALETTE.SoftCoral,
  'External API':  GLASS_PALETTE.SoftButter,
  Broker:          GLASS_PALETTE.SoftSeafoam,
  Cache:           GLASS_PALETTE.SoftSeafoam,
  Database:        GLASS_PALETTE.SoftDustyRose,
  'Control Plane': GLASS_PALETTE.SoftLavender,
  Kernel:          GLASS_PALETTE.SoftMint,
  'RB-Tree':       GLASS_PALETTE.SoftPeriwinkle,
  Scheduler:       GLASS_PALETTE.SoftLavender,
  Compute:         GLASS_PALETTE.SoftCoral,
  Blocked:         GLASS_PALETTE.SoftButter,
  Service:         GLASS_PALETTE.SoftPeriwinkle,
};

export const MATERIAL_PRESETS: Record<MaterialPresetKey, MaterialPreset> = {
  'matte-glass': { roughness: 0.48, opacity: 0.24, metalness: 0.10, clearcoat: 0.22, emissive: 0.36, edge: 0.52 },
  'obsidian':    { roughness: 0.72, opacity: 0.84, metalness: 0.28, clearcoat: 0.08, emissive: 0.24, edge: 0.42 },
  'crystal':     { roughness: 0.14, opacity: 0.14, metalness: 0.05, clearcoat: 0.85, emissive: 0.52, edge: 0.68 },
  'alloy':       { roughness: 0.34, opacity: 0.88, metalness: 0.78, clearcoat: 0.30, emissive: 0.22, edge: 0.48 },
};

export const ICON_PATHS: Record<IconKey, string> = {
  user:    '<circle cx="12" cy="8" r="3.5"/><path d="M5 19c0-3.5 3.1-6 7-6s7 2.5 7 6"/>',
  gateway: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
  lock:    '<rect x="6" y="11" width="12" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.5" r="1"/>',
  card:    '<rect x="3" y="6" width="18" height="12" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="7" y1="14.5" x2="11" y2="14.5"/>',
  bank:    '<polygon points="12,4 3,9 21,9"/><line x1="6" y1="9" x2="6" y2="17"/><line x1="10" y1="9" x2="10" y2="17"/><line x1="14" y1="9" x2="14" y2="17"/><line x1="18" y1="9" x2="18" y2="17"/><line x1="3" y1="19" x2="21" y2="19"/>',
  queue:   '<line x1="8" y1="6" x2="8" y2="18"/><line x1="12" y1="6" x2="12" y2="18"/><line x1="16" y1="6" x2="16" y2="18"/>',
  db:      '<ellipse cx="12" cy="6.5" rx="7" ry="2.8"/><path d="M5 6.5v5c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-5"/><path d="M5 11.5v5c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-5"/>',
  cpu:     '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="3" x2="9" y2="6"/><line x1="15" y1="3" x2="15" y2="6"/><line x1="9" y1="18" x2="9" y2="21"/><line x1="15" y1="18" x2="15" y2="21"/>',
};

export const DEFAULT_CUBE_APPEARANCE: AppearanceConfig = {
  materialType: 'matte-glass',
  roughness: 0.48,
  opacity: 0.24,
  metalness: 0.10,
  clearcoat: 0.22,
  boxScale: 1.0,
  boxHeight: 1.0,
  emissiveIntensity: 0.36,
  lightIntensity: 0.62,
  edgeOpacity: 0.52,
  showFloorPools: true,
  showIcons: true,
  showLabels: true,
};

export function getDefaultSuggestedDiff(node: Pick<SafeNode, 'label' | 'type' | 'protocol'>): SuggestedDiff {
  const lower = `${node.label} ${node.type}`.toLowerCase();
  if (lower.includes('auth')) {
    return {
      remove: 'const session = await gateway.verifyCallback(token);',
      add: 'const session = await jwtVerifier.verifyLocal(token, { jwksCacheMs: 60000 });',
      explanation: 'Eliminate Auth <-> Gateway circular RPC hop using cached JWKS verification.',
    };
  }
  if (lower.includes('bank') || lower.includes('external')) {
    return {
      remove: 'const res = await fetch(bankUrl, { method: "POST", body });',
      add: 'const res = await circuitBreaker.exec(() => fetchWithTimeout(bankUrl, 1200));',
      explanation: 'Wrap upstream bank calls in a 1.2s timeout and circuit breaker.',
    };
  }
  if (lower.includes('db') || lower.includes('postgres') || lower.includes('ledger') || lower.includes('sql')) {
    return {
      remove: 'const pool = new Pool({ max: 50, idleTimeoutMillis: 30000 });',
      add: 'const pool = new Pool({ max: 120, statement_timeout: 800, idleTimeoutMillis: 10000 });',
      explanation: 'Prevent connection pool saturation with bounded statement timeouts and PgBouncer.',
    };
  }
  if (lower.includes('redis') || lower.includes('cache')) {
    return {
      remove: 'await redis.zremrangebyscore(key, 0, windowStart);',
      add: 'await redis.evalsha(SLIDING_WINDOW_LUA, 1, key, windowStart, now, limit);',
      explanation: 'Collapse multi-roundtrip Redis commands into a single atomic Lua script.',
    };
  }
  if (lower.includes('kafka') || lower.includes('queue')) {
    return {
      remove: 'await consumer.run({ eachMessage: handleOne });',
      add: 'await consumer.run({ partitionsConsumedConcurrently: 4, eachBatch: handleBatch });',
      explanation: 'Enable concurrent batch consumption and dead-letter queue fallback.',
    };
  }
  return {
    remove: `const res = await ${node.protocol.toLowerCase().replace(/[^a-z0-9]/g, '') || 'client'}.call(payload);`,
    add: `const res = await withBreaker(() => callWithTimeout(payload, { timeoutMs: 800, retries: 2 }));`,
    explanation: `Add bounded timeout, jittered retry, and circuit isolation on ${node.label}.`,
  };
}

export function getNodeStyle(node: SafeNode): NodeVisualStyle {
  if (node.crashed) {
    return {
      state: 'crashed',
      bodyHex: 0x240f13,
      tintHex: 0xf87171,
      edgeHex: 0xfca5a5,
      lightHex: 0xf87171,
      css: '#f87171',
      glow: 'rgba(248, 113, 113, 0.24)',
    };
  }
  if (node.cascadedFailure) {
    return {
      state: 'cascaded',
      bodyHex: 0x241315,
      tintHex: 0xfb7185,
      edgeHex: 0xfecdd3,
      lightHex: 0xfb7185,
      css: '#fb7185',
      glow: 'rgba(251, 113, 133, 0.22)',
    };
  }
  if (node.injectedLatency > 0) {
    return {
      state: 'slow',
      bodyHex: 0x221a0d,
      tintHex: 0xf59e0b,
      edgeHex: 0xfde68a,
      lightHex: 0xfbbf24,
      css: '#f59e0b',
      glow: 'rgba(245, 158, 11, 0.2)',
    };
  }
  const g = (node.glass && GLASS_PALETTE[node.glass]) || ROLE_TO_GLASS[node.type] || GLASS_PALETTE.SoftPeriwinkle;
  return {
    state: 'healthy',
    bodyHex: g.bodyHex,
    tintHex: g.tintHex,
    edgeHex: g.edgeHex,
    lightHex: g.lightHex,
    css: g.css,
    glow: g.glow,
  };
}

export type PresetKey = 'upi' | 'ratelimiter' | 'scheduler';

export interface PresetDefinition {
  name: string;
  source: string;
  circularWarning: string | null;
  bottleneckHint: string;
  nodes: Array<Omit<SafeNode, 'injectedLatency' | 'crashed' | 'circuitBreaker'>>;
  edges: SafeEdge[];
}

export const PRESETS: Record<PresetKey, PresetDefinition> = {
  upi: {
    name: 'UPI Payment Gateway',
    source: `POST /checkout 502\nPaymentError: upstream timeout\n  at chargeCard (payment.ts:88)\n  at createOrder (orders.ts:142)\n  at route (gateway.ts:57)\nRetry 3/3 failed after 5000ms\npg pool: 48/50 connections busy\nkafka consumer lag: 12,480`,
    circularWarning: 'Cycle detected: API Gateway → Auth Service → API Gateway',
    bottleneckHint: 'Bank API (150ms) and Auth Service circular JWT validation dominate P95 tail latency.',
    nodes: [
      {
        id: 'client',
        label: 'User Client',
        type: 'Client',
        glass: 'SoftMint',
        icon: 'user',
        protocol: 'HTTP/3',
        baseLatency: 8,
        maxRps: 5000,
        pos: [-2.4, 0, -2.8],
        suggestedDiff: {
          remove: 'await fetch("/checkout", { method: "POST", body });',
          add: 'await fetch("/checkout", { method: "POST", headers: { "Idempotency-Key": uuid() }, body });',
          explanation: 'Attach idempotency keys to prevent duplicate charges during retries.',
        },
      },
      {
        id: 'gateway',
        label: 'API Gateway',
        type: 'Gateway',
        glass: 'SoftPeriwinkle',
        icon: 'gateway',
        protocol: 'HTTPS',
        baseLatency: 12,
        maxRps: 3600,
        pos: [-1.1, 0, -1.0],
        suggestedDiff: {
          remove: 'app.post("/checkout", (req) => proxy.forward(req));',
          add: 'app.post("/checkout", rateLimit(3000), timeout(1500), (req) => proxy.forward(req));',
          explanation: 'Enforce edge rate limits and shed excess checkout bursts before Auth/Payment saturation.',
        },
      },
      {
        id: 'auth',
        label: 'Auth Service',
        type: 'Microservice',
        glass: 'SoftLavender',
        icon: 'lock',
        protocol: 'JWT',
        baseLatency: 125,
        maxRps: 2200,
        pos: [-3.6, 0, 0.6],
        suggestedDiff: {
          remove: 'const claims = await gateway.introspectToken(req.headers.authorization);',
          add: 'const claims = await localJwksVerifier.verify(token, { cacheTtlSec: 300 });',
          explanation: 'Break circular dependency back to API Gateway using local JWKS signature verification.',
        },
      },
      {
        id: 'worker',
        label: 'Payment Service',
        type: 'Microservice',
        glass: 'SoftDustyRose',
        icon: 'card',
        protocol: 'gRPC',
        baseLatency: 18,
        maxRps: 2600,
        pos: [0.6, 0, 0.4],
        suggestedDiff: {
          remove: 'const res = await gateway.charge(order);',
          add: 'const res = await paymentBreaker.fire(() => bankClient.charge(order, { timeoutMs: 1200 }));',
          explanation: 'Isolate slow Bank API calls behind a circuit breaker with 1.2s deadline.',
        },
      },
      {
        id: 'bank',
        label: 'Bank API',
        type: 'External API',
        glass: 'SoftButter',
        icon: 'bank',
        protocol: 'v2.1',
        baseLatency: 150,
        maxRps: 1800,
        pos: [3.6, 0, -0.4],
        suggestedDiff: {
          remove: 'await npci.post("/upi/collect", payload);',
          add: 'await retryWithJitter(() => npci.post("/upi/collect", payload, { timeout: 900 }), 2);',
          explanation: 'Bound external NPCI/Bank rail latency and enqueue async reconciliation on timeout.',
        },
      },
      {
        id: 'kafka',
        label: 'Event Queue',
        type: 'Broker',
        glass: 'SoftSeafoam',
        icon: 'queue',
        protocol: 'Kafka',
        baseLatency: 24,
        maxRps: 4500,
        pos: [-1.4, 0, 2.8],
        suggestedDiff: {
          remove: 'await consumer.run({ eachMessage: writeLedger });',
          add: 'await consumer.run({ partitionsConsumedConcurrently: 6, eachBatch: writeLedgerBatch });',
          explanation: 'Drain the 12,480-message consumer lag via parallel batch commits.',
        },
      },
      {
        id: 'ledger',
        label: 'Postgres DB',
        type: 'Database',
        glass: 'SoftPeriwinkle',
        icon: 'db',
        protocol: 'SQL',
        baseLatency: 22,
        maxRps: 2400,
        pos: [3.2, 0, 2.4],
        suggestedDiff: {
          remove: 'const pool = new Pool({ max: 50 });',
          add: 'const pool = new Pool({ max: 120, connectionString: PGBOUNCER_TX_URL, statement_timeout: 800 });',
          explanation: 'Route writes through PgBouncer transaction pooling to prevent 48/50 connection exhaustion.',
        },
      },
    ],
    edges: [
      { from: 'client', to: 'gateway', protocol: 'HTTP/3' },
      { from: 'gateway', to: 'auth', protocol: 'JWT' },
      { from: 'auth', to: 'gateway', protocol: 'JWT' },
      { from: 'gateway', to: 'worker', protocol: 'gRPC' },
      { from: 'worker', to: 'bank', protocol: 'HTTPS' },
      { from: 'worker', to: 'kafka', protocol: 'TCP' },
      { from: 'kafka', to: 'ledger', protocol: 'SQL' },
      { from: 'bank', to: 'ledger', protocol: 'Webhook' },
    ],
  },
  ratelimiter: {
    name: 'Distributed Rate Limiter',
    source: `{\n  "architecture": "Distributed Rate Limiter",\n  "algorithm": "Sliding Window Log",\n  "nodes": ["Edge CDN", "LB Proxy", "Limiter Node", "Redis Cluster", "Rules Config", "Origin API"]\n}`,
    circularWarning: null,
    bottleneckHint: 'Redis Cluster Lua pipelining keeps Limiter Node overhead under 12ms even at 4,000+ RPS.',
    nodes: [
      {
        id: 'cdn',
        label: 'Edge CDN',
        type: 'Edge',
        glass: 'SoftMint',
        icon: 'user',
        protocol: 'HTTP/3',
        baseLatency: 4,
        maxRps: 6000,
        pos: [-4.5, 0, 0],
        suggestedDiff: {
          remove: 'return fetch(originRequest);',
          add: 'if (edgeTokenBucket.allow(ip)) return fetch(originRequest); return new Response("429", { status: 429 });',
          explanation: 'Pre-filter abusive traffic bursts directly at the Cloudflare Edge PoP.',
        },
      },
      {
        id: 'lb',
        label: 'LB Proxy',
        type: 'Load Balancer',
        glass: 'SoftPeriwinkle',
        icon: 'gateway',
        protocol: 'HTTP/2',
        baseLatency: 6,
        maxRps: 5000,
        pos: [-2.0, 0, 0],
        suggestedDiff: {
          remove: 'upstream.roundRobin(req);',
          add: 'upstream.consistentHash(req.tenantId, { keepAlive: true });',
          explanation: 'Use tenant-key consistent hashing for higher L1 rule-cache locality.',
        },
      },
      {
        id: 'limiter',
        label: 'Limiter Node',
        type: 'Middleware',
        glass: 'SoftLavender',
        icon: 'lock',
        protocol: 'gRPC',
        baseLatency: 9,
        maxRps: 3800,
        pos: [0.5, 0, 0],
        suggestedDiff: {
          remove: 'const count = await redis.incr(key);',
          add: 'const allowed = await localQuotaBatcher.checkOrFailOpen(tenantId, 20);',
          explanation: 'Batch Redis counter syncs and fail open safely if Redis tail latency spikes.',
        },
      },
      {
        id: 'redis',
        label: 'Redis Cluster',
        type: 'Cache',
        glass: 'SoftSeafoam',
        icon: 'queue',
        protocol: 'RESP',
        baseLatency: 2,
        maxRps: 5500,
        pos: [0.5, 0, -2.8],
        suggestedDiff: {
          remove: 'await redis.zadd(k, now, id); await redis.zcard(k);',
          add: 'await redis.evalsha(SLIDING_LOG_SHA, 1, k, now, windowMs, limit);',
          explanation: 'Replace 2-step ZSET operations with a single atomic Lua script.',
        },
      },
      {
        id: 'rules',
        label: 'Rules Config',
        type: 'Control Plane',
        glass: 'SoftDustyRose',
        icon: 'db',
        protocol: 'gRPC',
        baseLatency: 14,
        maxRps: 4000,
        pos: [0.5, 0, 2.8],
        suggestedDiff: {
          remove: 'const rules = await controlPlane.fetchRules();',
          add: 'const rules = rulesWatchStream.getSnapshot();',
          explanation: 'Subscribe to push-based gRPC config deltas instead of polling.',
        },
      },
      {
        id: 'origin',
        label: 'Origin API',
        type: 'Backend',
        glass: 'SoftCoral',
        icon: 'card',
        protocol: 'REST',
        baseLatency: 28,
        maxRps: 2500,
        pos: [3.6, 0, 0],
        suggestedDiff: {
          remove: 'app.use(express.json());',
          add: 'app.use(shedLoad({ maxConcurrent: 400, maxQueueMs: 120 }));',
          explanation: 'Add adaptive concurrency limits on the origin backend.',
        },
      },
    ],
    edges: [
      { from: 'cdn', to: 'lb', protocol: 'HTTP/3' },
      { from: 'lb', to: 'limiter', protocol: 'gRPC' },
      { from: 'limiter', to: 'redis', protocol: 'RESP' },
      { from: 'rules', to: 'limiter', protocol: 'Stream' },
      { from: 'limiter', to: 'origin', protocol: 'REST' },
    ],
  },
  scheduler: {
    name: 'OS Process Scheduler',
    source: `{\n  "architecture": "OS Process Scheduler (CFS)",\n  "quantum_ms": 4,\n  "nodes": ["Syscall Queue", "Ready Queue", "CFS Dispatcher", "CPU Core 0", "CPU Core 1", "I/O Wait Queue"]\n}`,
    circularWarning: 'Cycle detected: Ready Queue → CFS Dispatcher → CPU Core 0 → I/O Wait Queue → Ready Queue',
    bottleneckHint: 'I/O Wait Queue preemption loop increases turnaround latency when DMA bursts occur.',
    nodes: [
      {
        id: 'sys',
        label: 'Syscall Queue',
        type: 'Kernel',
        glass: 'SoftMint',
        icon: 'queue',
        protocol: 'IRQ',
        baseLatency: 1,
        maxRps: 6000,
        pos: [-4.2, 0, 0],
        suggestedDiff: {
          remove: 'sys_read(fd, buf, len);',
          add: 'io_uring_submit_and_wait(ring, 1);',
          explanation: 'Batch syscalls through io_uring to minimize ring-0 context transitions.',
        },
      },
      {
        id: 'ready',
        label: 'Ready Queue',
        type: 'RB-Tree',
        glass: 'SoftPeriwinkle',
        icon: 'queue',
        protocol: 'IPC',
        baseLatency: 2,
        maxRps: 5000,
        pos: [-1.8, 0, 0],
        suggestedDiff: {
          remove: 'spin_lock(&rq->lock);',
          add: 'per_cpu_rq_enqueue(task, smp_processor_id());',
          explanation: 'Partition runqueues per CPU core to eliminate global lock contention.',
        },
      },
      {
        id: 'cfs',
        label: 'CFS Dispatcher',
        type: 'Scheduler',
        glass: 'SoftLavender',
        icon: 'gateway',
        protocol: 'Ring0',
        baseLatency: 3,
        maxRps: 4500,
        pos: [0.6, 0, 0],
        suggestedDiff: {
          remove: 'if (vruntime_diff > min_granularity) preempt();',
          add: 'if (eevdf_eligible(se) && deadline_expired(se)) context_switch();',
          explanation: 'Adopt EEVDF virtual-deadline selection to prevent interactive task starvation.',
        },
      },
      {
        id: 'cpu0',
        label: 'CPU Core 0',
        type: 'Compute',
        glass: 'SoftCoral',
        icon: 'cpu',
        protocol: 'Bus',
        baseLatency: 5,
        maxRps: 3200,
        pos: [3.2, 0, -1.8],
        suggestedDiff: {
          remove: 'schedule_task_any_core(task);',
          add: 'schedule_with_llc_affinity(task, core0_llc_domain);',
          explanation: 'Pin cache-hot runnable tasks to Core 0 L2/L3 cache domain.',
        },
      },
      {
        id: 'cpu1',
        label: 'CPU Core 1',
        type: 'Compute',
        glass: 'SoftDustyRose',
        icon: 'cpu',
        protocol: 'Bus',
        baseLatency: 5,
        maxRps: 3200,
        pos: [3.2, 0, 1.8],
        suggestedDiff: {
          remove: 'idle_loop();',
          add: 'work_steal_from_busy_core(core0_rq, STEAL_BATCH_2);',
          explanation: 'Enable bounded work-stealing on Core 1 when Core 0 queue depth exceeds 4.',
        },
      },
      {
        id: 'io',
        label: 'I/O Wait Queue',
        type: 'Blocked',
        glass: 'SoftButter',
        icon: 'db',
        protocol: 'DMA',
        baseLatency: 16,
        maxRps: 2200,
        pos: [0.6, 0, 3.0],
        suggestedDiff: {
          remove: 'blk_mq_submit_bio(bio); wait_for_completion();',
          add: 'blk_mq_poll_nvme(queue, BIO_HIPRI);',
          explanation: 'Use NVMe hybrid polling to cut DMA wakeup latency on critical I/O.',
        },
      },
    ],
    edges: [
      { from: 'sys', to: 'ready', protocol: 'Enqueue' },
      { from: 'ready', to: 'cfs', protocol: 'PickNext' },
      { from: 'cfs', to: 'cpu0', protocol: 'ContextSwitch' },
      { from: 'cfs', to: 'cpu1', protocol: 'ContextSwitch' },
      { from: 'cpu0', to: 'io', protocol: 'Block' },
      { from: 'io', to: 'ready', protocol: 'Wakeup' },
    ],
  },
};
