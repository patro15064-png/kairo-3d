import { animate } from 'animejs';
import {
  DEFAULT_CUBE_APPEARANCE,
  ICON_PATHS,
  MATERIAL_PRESETS,
  PRESETS,
  getDefaultSuggestedDiff,
  getNodeStyle,
  type PresetKey,
} from '../core/presets';
import { escapeHtml } from '../core/securityGuard';
import type {
  AppearanceConfig,
  ByokProvider,
  MaterialPresetKey,
  SafeExecutionGraph,
  SimulationSummary,
} from '../core/types';
import { configureTrainedModel, isCustomTrainedEndpoint } from '../engine/byokRouter';
import { analyzeAndSimulateGraph } from '../engine/graphEngine';
import { render2DSVG, update2DPackets } from '../render/svgRenderer';
import { ThreeStudioEngine } from '../render/threeScene';

const APPEARANCE_STORAGE_KEY = 'kairo_appearance';
const BYOK_KEY_STORAGE = 'kairo_api_key';
const BYOK_PROVIDER_STORAGE = 'kairo_api_provider';
const TRAINED_MODEL_STORAGE = 'kairo_trained_model';
const TRAINED_ENDPOINT_STORAGE = 'kairo_trained_endpoint';
const VALID_PROVIDERS = new Set<ByokProvider>([
  'Kairo Cloud',
  'OpenAI',
  'OpenRouter',
  'Groq',
  'Hugging Face',
  'Adaption',
  'Local Ollama',
]);

export interface StoredByokState {
  provider: ByokProvider;
  apiKey: string;
  remember: boolean;
}

export function loadStoredByokConfig(
  sessionStore: Pick<Storage, 'getItem'> | undefined = globalThis.sessionStorage,
  localStore: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage
): StoredByokState {
  const sessionKey = sessionStore?.getItem(BYOK_KEY_STORAGE) || '';
  const sessionProvider = sessionStore?.getItem(BYOK_PROVIDER_STORAGE) as ByokProvider | null;
  const localKey = localStore?.getItem(BYOK_KEY_STORAGE) || '';
  const localProvider = localStore?.getItem(BYOK_PROVIDER_STORAGE) as ByokProvider | null;

  if (sessionKey) {
    return {
      provider:
        sessionProvider && VALID_PROVIDERS.has(sessionProvider) ? sessionProvider : 'Hugging Face',
      apiKey: sessionKey,
      remember: false,
    };
  }
  if (localKey) {
    return {
      provider:
        localProvider && VALID_PROVIDERS.has(localProvider) ? localProvider : 'Hugging Face',
      apiKey: localKey,
      remember: true,
    };
  }

  // With no stored key the hosted Cloudflare model is the only provider that can answer,
  // so it is the default rather than a provider that would immediately demand a token.
  const fallbackProvider = sessionProvider || localProvider;
  return {
    provider:
      fallbackProvider && VALID_PROVIDERS.has(fallbackProvider) ? fallbackProvider : 'Kairo Cloud',
    apiKey: '',
    remember: false,
  };
}

export function saveStoredByokConfig(
  provider: ByokProvider,
  apiKey: string,
  remember: boolean,
  sessionStore: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.sessionStorage,
  localStore: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage
): void {
  if (remember) {
    localStore?.setItem(BYOK_PROVIDER_STORAGE, provider);
    localStore?.setItem(BYOK_KEY_STORAGE, apiKey);
    sessionStore?.removeItem(BYOK_PROVIDER_STORAGE);
    sessionStore?.removeItem(BYOK_KEY_STORAGE);
  } else {
    sessionStore?.setItem(BYOK_PROVIDER_STORAGE, provider);
    sessionStore?.setItem(BYOK_KEY_STORAGE, apiKey);
    localStore?.removeItem(BYOK_PROVIDER_STORAGE);
    localStore?.removeItem(BYOK_KEY_STORAGE);
  }
}

export function clearStoredByokConfig(
  sessionStore: Pick<Storage, 'removeItem'> | undefined = globalThis.sessionStorage,
  localStore: Pick<Storage, 'removeItem'> | undefined = globalThis.localStorage
): void {
  sessionStore?.removeItem(BYOK_KEY_STORAGE);
  sessionStore?.removeItem(BYOK_PROVIDER_STORAGE);
  localStore?.removeItem(BYOK_KEY_STORAGE);
  localStore?.removeItem(BYOK_PROVIDER_STORAGE);
}

/**
 * The fine-tune's model ID and endpoint are configuration, not credentials, so they live in
 * localStorage and survive a cleared key. Empty values fall back to the built-in defaults.
 */
export function loadStoredTrainedModel(
  store: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage
): { modelId: string; endpointUrl: string } {
  try {
    return {
      modelId: store?.getItem(TRAINED_MODEL_STORAGE) ?? '',
      endpointUrl: store?.getItem(TRAINED_ENDPOINT_STORAGE) ?? '',
    };
  } catch {
    return { modelId: '', endpointUrl: '' };
  }
}

export function saveStoredTrainedModel(
  modelId: string,
  endpointUrl: string,
  store: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage
): void {
  try {
    if (modelId) store?.setItem(TRAINED_MODEL_STORAGE, modelId);
    else store?.removeItem(TRAINED_MODEL_STORAGE);
    if (endpointUrl) store?.setItem(TRAINED_ENDPOINT_STORAGE, endpointUrl);
    else store?.removeItem(TRAINED_ENDPOINT_STORAGE);
  } catch {
    // Ignore storage quota errors
  }
}

export interface StudioActionHandlers {
  onOfflineParse?: (
    tab: 'paste' | 'github' | 'upload',
    codeText: string,
    githubUrl: string
  ) => Promise<void> | void;
  onAiExtract?: (
    tab: 'paste' | 'github' | 'upload',
    codeText: string,
    githubUrl: string,
    provider: ByokProvider,
    apiKey: string
  ) => Promise<void>;
  onFileUpload?: (file: File) => Promise<void>;
  onShare?: (graph: SafeExecutionGraph, rps: number) => Promise<void> | void;
  onExport?: (
    format: string,
    graph: SafeExecutionGraph,
    getSnapshotDataUrl: () => string | Promise<string>
  ) => void;
}

const APPEARANCE_NUMERIC_RANGES: Record<
  | 'roughness'
  | 'opacity'
  | 'metalness'
  | 'clearcoat'
  | 'boxScale'
  | 'boxHeight'
  | 'emissiveIntensity'
  | 'lightIntensity'
  | 'edgeOpacity',
  [number, number]
> = {
  roughness: [0.05, 1.0],
  opacity: [0.05, 0.95],
  metalness: [0, 1],
  clearcoat: [0, 1],
  boxScale: [0.6, 1.5],
  boxHeight: [0.5, 1.6],
  emissiveIntensity: [0, 1.2],
  lightIntensity: [0, 2],
  edgeOpacity: [0, 1],
};

function coerceAppearanceNumber(
  value: unknown,
  fallback: number,
  range: [number, number]
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(range[1], Math.max(range[0], value));
}

function loadAppearance(): AppearanceConfig {
  const defaults = { ...DEFAULT_CUBE_APPEARANCE };
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaults;
    const src = parsed as Record<string, unknown>;

    // Stored values are untrusted: a stale or hand-edited blob must never crash init().
    const materialType =
      typeof src.materialType === 'string' &&
      Object.prototype.hasOwnProperty.call(MATERIAL_PRESETS, src.materialType)
        ? (src.materialType as MaterialPresetKey)
        : defaults.materialType;

    return {
      materialType,
      roughness: coerceAppearanceNumber(
        src.roughness,
        defaults.roughness,
        APPEARANCE_NUMERIC_RANGES.roughness
      ),
      opacity: coerceAppearanceNumber(
        src.opacity,
        defaults.opacity,
        APPEARANCE_NUMERIC_RANGES.opacity
      ),
      metalness: coerceAppearanceNumber(
        src.metalness,
        defaults.metalness,
        APPEARANCE_NUMERIC_RANGES.metalness
      ),
      clearcoat: coerceAppearanceNumber(
        src.clearcoat,
        defaults.clearcoat,
        APPEARANCE_NUMERIC_RANGES.clearcoat
      ),
      boxScale: coerceAppearanceNumber(
        src.boxScale,
        defaults.boxScale,
        APPEARANCE_NUMERIC_RANGES.boxScale
      ),
      boxHeight: coerceAppearanceNumber(
        src.boxHeight,
        defaults.boxHeight,
        APPEARANCE_NUMERIC_RANGES.boxHeight
      ),
      emissiveIntensity: coerceAppearanceNumber(
        src.emissiveIntensity,
        defaults.emissiveIntensity,
        APPEARANCE_NUMERIC_RANGES.emissiveIntensity
      ),
      lightIntensity: coerceAppearanceNumber(
        src.lightIntensity,
        defaults.lightIntensity,
        APPEARANCE_NUMERIC_RANGES.lightIntensity
      ),
      edgeOpacity: coerceAppearanceNumber(
        src.edgeOpacity,
        defaults.edgeOpacity,
        APPEARANCE_NUMERIC_RANGES.edgeOpacity
      ),
      showFloorPools:
        typeof src.showFloorPools === 'boolean' ? src.showFloorPools : defaults.showFloorPools,
      showIcons: typeof src.showIcons === 'boolean' ? src.showIcons : defaults.showIcons,
      showLabels: typeof src.showLabels === 'boolean' ? src.showLabels : defaults.showLabels,
    };
  } catch {
    return defaults;
  }
}

function persistAppearance(app: AppearanceConfig): void {
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(app));
  } catch {
    // Ignore storage quota errors
  }
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export class WorkspaceController {
  private presetKey: PresetKey | null = 'upi';
  private graph: SafeExecutionGraph = {
    name: PRESETS.upi.name,
    source: PRESETS.upi.source,
    circularWarning: PRESETS.upi.circularWarning,
    bottleneckHint: PRESETS.upi.bottleneckHint,
    nodes: [],
    edges: [],
  };
  private viewMode: '3d' | '2d' = '3d';
  private transitioning2D = false;
  private playing = true;
  private rps = 1200;
  private selectedNodeId: string | null = 'auth';
  private hoveredNodeId: string | null = null;
  private leftOpen = true;
  private rightOpen = true;
  private customizerOpen = false;
  private activeInputTab: 'paste' | 'github' | 'upload' = 'paste';
  private appearance: AppearanceConfig = loadAppearance();
  private apiKey: string;
  private apiProvider: ByokProvider;
  private rememberKey: boolean;

  private lastSummary: SimulationSummary = {
    p95Latency: 0,
    throughput: 100,
    activeBottlenecks: 0,
    crashedCount: 0,
    cascadedCount: 0,
    slowCount: 0,
    criticalPathIds: [],
  };

  private metricsThrottleTimer: number | null = null;
  private lastMetricsRenderTime = 0;
  private viewSwitchTimeout: number | null = null;

  private readonly threeEngine: ThreeStudioEngine;
  private handlers: StudioActionHandlers = {};

  constructor() {
    const stored = loadStoredByokConfig();
    configureTrainedModel(loadStoredTrainedModel());
    this.apiProvider = stored.provider;
    this.apiKey = stored.apiKey;
    this.rememberKey = stored.remember;

    const threeContainer = document.getElementById('three-container')!;
    const labelsLayer = document.getElementById('labels-layer')!;
    const viewportEl = document.getElementById('viewport')!;

    this.threeEngine = new ThreeStudioEngine(
      threeContainer,
      labelsLayer,
      viewportEl,
      {
        getNodes: () => this.graph.nodes,
        getEdges: () => this.graph.edges,
        getAppearance: () => this.appearance,
        getSelectedNodeId: () => this.selectedNodeId,
        getHoveredNodeId: () => this.hoveredNodeId,
        setHoveredNodeId: (id) => {
          this.hoveredNodeId = id;
        },
        getViewMode: () => this.viewMode,
        isTransitioning2D: () => this.transitioning2D,
        isPlaying: () => this.playing,
        getRps: () => this.rps,
        onSelectNode: (id) => this.selectNode(id),
      },
      (now, packets) => update2DPackets(now, this.graph.nodes, packets)
    );
  }

  public setActionHandlers(handlers: StudioActionHandlers): void {
    this.handlers = handlers;
  }

  public init(): void {
    this.bindUIEvents();
    this.syncCustomizerControls();
    this.threeEngine.start();
  }

  public getGraph(): SafeExecutionGraph {
    return this.graph;
  }

  public getRps(): number {
    return this.rps;
  }

  public loadPreset(key: PresetKey): void {
    // Guard every caller: `PRESETS[key]` on a prototype key (e.g. "constructor")
    // is not a PresetDefinition and would throw on `.nodes`.
    if (!Object.prototype.hasOwnProperty.call(PRESETS, key)) return;
    const p = PRESETS[key];
    this.presetKey = key;
    this.graph = {
      name: p.name,
      source: p.source,
      circularWarning: p.circularWarning,
      bottleneckHint: p.bottleneckHint,
      nodes: p.nodes.map((n) => ({
        ...n,
        pos: [...n.pos] as [number, number, number],
        injectedLatency: 0,
        crashed: false,
        circuitBreaker: false,
        cascadedFailure: false,
      })),
      edges: p.edges.map((e) => ({ ...e })),
    };

    this.selectedNodeId =
      this.graph.nodes[2]?.id ?? this.graph.nodes[0]?.id ?? null;

    document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === key);
    });

    this.lastSummary = analyzeAndSimulateGraph(this.graph, this.rps);
    this.threeEngine.rebuildScene();
    this.render2DSVGWrapper(false);
    this.renderAllUI();
  }

  public applyExtractedGraph(nextGraph: SafeExecutionGraph, nextRps?: number): void {
    this.presetKey = null;
    document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((b) => {
      b.classList.remove('active');
    });

    if (typeof nextRps === 'number' && Number.isFinite(nextRps)) {
      this.rps = Math.min(5000, Math.max(10, Math.round(nextRps)));
      const rpsSlider = document.getElementById('rps-slider') as HTMLInputElement | null;
      const rpsDisplay = document.getElementById('rps-display');
      if (rpsSlider) rpsSlider.value = String(this.rps);
      if (rpsDisplay) rpsDisplay.textContent = `${this.rps.toLocaleString()} RPS`;
    }

    this.graph = nextGraph;
    this.selectedNodeId = this.graph.nodes[0]?.id ?? null;
    this.lastSummary = analyzeAndSimulateGraph(this.graph, this.rps);
    this.threeEngine.rebuildScene();
    this.render2DSVGWrapper(false);
    this.renderAllUI();
  }

  public selectNode(id: string | null): void {
    this.selectedNodeId = id;
    this.threeEngine.updateNodeVisuals();
    this.render2DSVGWrapper(true);
    this.renderLeftInventory();
    this.renderRightInspector();
  }

  public setLoading(open: boolean, statusText = 'Extracting architecture graph...'): void {
    const overlay = document.getElementById('loading-overlay');
    const label = document.getElementById('loading-status-text');
    if (label) label.textContent = statusText;
    overlay?.classList.toggle('open', open);
  }

  public openModal(id: string): void {
    const backdrop = document.getElementById(id);
    if (!backdrop) return;
    backdrop.classList.add('open');
    const modal = backdrop.querySelector<HTMLElement>('.modal');
    if (modal && !prefersReducedMotion()) {
      animate(modal, {
        opacity: [0, 1],
        translateY: [10, 0],
        scale: [0.97, 1],
        duration: 220,
        ease: 'outCubic',
      });
    }
  }

  public closeModal(id: string): void {
    const backdrop = document.getElementById(id);
    if (!backdrop) return;
    backdrop.classList.remove('open');
  }

  public showToast(msg: string, type: '' | 'success' | 'error' = ''): void {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`.trim();
    el.textContent = msg;
    container.appendChild(el);

    if (!prefersReducedMotion()) {
      animate(el, {
        opacity: [0, 1],
        translateX: [20, 0],
        duration: 200,
        ease: 'outCubic',
      });
    }

    window.setTimeout(() => {
      if (!prefersReducedMotion()) {
        animate(el, {
          opacity: [1, 0],
          translateX: [0, 14],
          duration: 180,
          ease: 'inCubic',
          onComplete: () => el.remove(),
        });
      } else {
        el.remove();
      }
    }, 3000);
  }

  private render2DSVGWrapper(skipNodePop: boolean): void {
    render2DSVG(
      this.graph.nodes,
      this.graph.edges,
      this.threeEngine.getPackets(),
      this.selectedNodeId,
      (id) => this.selectNode(id),
      skipNodePop
    );
  }

  private scheduleMetricsUpdate(immediate = false): void {
    const run = (): void => {
      this.lastMetricsRenderTime = performance.now();
      this.lastSummary = analyzeAndSimulateGraph(this.graph, this.rps);
      this.applyMetricsToDom();
      this.threeEngine.updateNodeVisuals();
    };

    if (immediate) {
      if (this.metricsThrottleTimer !== null) {
        window.clearTimeout(this.metricsThrottleTimer);
        this.metricsThrottleTimer = null;
      }
      run();
      return;
    }

    const now = performance.now();
    const elapsed = now - this.lastMetricsRenderTime;
    if (elapsed >= 100) {
      run();
    } else if (this.metricsThrottleTimer === null) {
      this.metricsThrottleTimer = window.setTimeout(() => {
        this.metricsThrottleTimer = null;
        run();
      }, 100 - elapsed);
    }
  }

  private applyMetricsToDom(): void {
    const { p95Latency, throughput, activeBottlenecks, crashedCount, cascadedCount } =
      this.lastSummary;

    const p95El = document.getElementById('metric-p95');
    if (p95El) {
      p95El.textContent = `${p95Latency} ms`;
      p95El.className = 'metric-val' + (crashedCount > 0 || cascadedCount > 0 ? ' crit' : '');
    }

    const tpEl = document.getElementById('metric-throughput');
    if (tpEl) {
      tpEl.textContent = `${throughput.toFixed(1)}%`;
      tpEl.className =
        'metric-val' + (throughput < 80 ? ' crit' : throughput >= 98 ? ' ok' : '');
    }

    const bnEl = document.getElementById('metric-bottlenecks');
    if (bnEl) {
      bnEl.textContent = String(activeBottlenecks);
      bnEl.className =
        'metric-val' +
        (crashedCount > 0 || cascadedCount > 0
          ? ' crit'
          : activeBottlenecks === 0
            ? ' ok'
            : '');
    }
  }

  private renderLeftInventory(): void {
    const sourceViewer = document.getElementById('source-code-viewer');
    if (sourceViewer) sourceViewer.textContent = this.graph.source;

    const badge = document.getElementById('node-count-badge');
    if (badge) badge.textContent = String(this.graph.nodes.length);

    const warnContainer = document.getElementById('circular-warning-container');
    if (warnContainer) {
      warnContainer.innerHTML = this.graph.circularWarning
        ? `<div class="warning-box">⚠ ${escapeHtml(this.graph.circularWarning)}</div>`
        : '';
    }

    const searchInput = document.getElementById('node-search') as HTMLInputElement | null;
    const query = (searchInput?.value ?? '').toLowerCase();
    const list = document.getElementById('node-list-container');
    if (!list) return;
    list.innerHTML = '';

    this.graph.nodes
      .filter(
        (n) =>
          n.label.toLowerCase().includes(query) ||
          n.protocol.toLowerCase().includes(query) ||
          n.type.toLowerCase().includes(query)
      )
      .forEach((n) => {
        const st = getNodeStyle(n);
        const effLat = n.effectiveLatency ?? n.baseLatency + n.injectedLatency;
        const pillClass =
          st.state === 'crashed' || st.state === 'cascaded'
            ? 'crit'
            : st.state === 'slow'
              ? 'warn'
              : '';
        const pillLabel = n.crashed
          ? 'Crashed'
          : n.cascadedFailure
            ? 'Cascaded'
            : `${effLat}ms`;

        const item = document.createElement('div');
        item.className = 'node-list-item' + (this.selectedNodeId === n.id ? ' selected' : '');
        item.style.setProperty('--node-color', st.css);
        item.innerHTML = `
          <div class="node-item-info">
            <span class="node-item-title"><span class="node-swatch"></span>${escapeHtml(n.label)}</span>
            <span class="node-item-sub">${escapeHtml(n.type)} • ${escapeHtml(n.protocol)}</span>
          </div>
          <span class="latency-pill ${pillClass}">${escapeHtml(pillLabel)}</span>
        `;
        item.onclick = () => this.selectNode(n.id);
        list.appendChild(item);
      });
  }

  private renderRightInspector(): void {
    const panel = document.getElementById('right-panel');
    if (!panel) return;
    const node = this.graph.nodes.find((n) => n.id === this.selectedNodeId);

    if (!node) {
      const degraded = this.graph.nodes.filter(
        (n) => n.crashed || n.cascadedFailure || n.injectedLatency > 0
      );
      panel.innerHTML = `
        <div class="right-panel-inner">
          <div class="card">
            <div class="card-title">System Bottleneck Summary</div>
            <p style="font-size:11.5px; color:var(--text-secondary); line-height:1.5;">
              ${escapeHtml(this.graph.bottleneckHint || 'Click any Kairo cube in the canvas or inventory list to inspect details, inject chaos, or apply AI resilience fixes.')}
            </p>
            <div class="kv-row"><span>Total Services</span><strong>${this.graph.nodes.length}</strong></div>
            <div class="kv-row"><span>Active Connections</span><strong>${this.graph.edges.length}</strong></div>
            <div class="kv-row"><span>Degraded Nodes</span><strong style="color:${degraded.length ? '#fca5a5' : '#86efac'}">${degraded.length}</strong></div>
          </div>
        </div>
      `;
      return;
    }

    const st = getNodeStyle(node);
    const connectedEdges = this.graph.edges.filter(
      (e) => e.from === node.id || e.to === node.id
    ).length;
    const healthText = node.crashed
      ? 'Crashed'
      : node.cascadedFailure
        ? 'Cascaded Failure'
        : node.injectedLatency > 0
          ? `Slow (+${node.injectedLatency}ms)`
          : 'Healthy';
    const iconMarkup = ICON_PATHS[node.icon] || ICON_PATHS.cpu;
    const diff = node.suggestedDiff ?? getDefaultSuggestedDiff(node);
    const effLat = node.effectiveLatency ?? node.baseLatency + node.injectedLatency;

    panel.innerHTML = `
      <div class="right-panel-inner">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <h3 style="font-size:13.5px; font-weight:600; display:flex; align-items:center; gap:8px;">
            <span style="width:7px; height:7px; border-radius:50%; background:${st.css}; box-shadow:0 0 8px ${st.css}; display:inline-block;"></span>
            ${escapeHtml(node.label)}
          </h3>
          <button class="btn" style="padding:2px 6px;" id="btn-inspector-close">✕</button>
        </div>

        <div class="inspector-glass-preview" style="border-color: rgba(148, 163, 184, 0.16); box-shadow: inset 0 0 18px ${st.glow};">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#dbeafe" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="filter: drop-shadow(0 0 5px ${st.css});">
            ${iconMarkup}
          </svg>
        </div>

        <div class="card">
          <div class="card-title">Inspector</div>
          <div class="kv-row"><span>Base / Effective</span><strong>${node.baseLatency} ms → ${effLat} ms</strong></div>
          <div class="kv-row"><span>Connected Edges</span><strong>${connectedEdges}</strong></div>
          <div class="kv-row"><span>Status</span><strong style="color:${st.css}">${escapeHtml(healthText)}</strong></div>
        </div>

        <div class="card">
          <div class="card-title">Chaos Controls</div>
          <div class="slider-group">
            <div class="slider-header">
              <span style="color:var(--text-secondary)">Inject Latency</span>
              <strong id="chaos-latency-value" style="color:#fde68a; font-family:var(--font-mono);">+${node.injectedLatency} ms</strong>
            </div>
            <input type="range" min="0" max="2000" step="50" value="${node.injectedLatency}" id="chaos-latency-slider" />
          </div>

          <div class="toggle-row">
            <span>Crash Service</span>
            <label class="switch">
              <input type="checkbox" id="chaos-crash-toggle" ${node.crashed ? 'checked' : ''} />
              <span class="slider-round danger"></span>
            </label>
          </div>

          <div class="toggle-row">
            <span>Circuit Breaker</span>
            <label class="switch">
              <input type="checkbox" id="chaos-cb-toggle" ${node.circuitBreaker ? 'checked' : ''} />
              <span class="slider-round"></span>
            </label>
          </div>
        </div>

        <div class="card">
          <div class="card-title">AI Suggested Fix</div>
          ${diff.explanation ? `<p style="font-size:11px; color:var(--text-secondary); line-height:1.4;">${escapeHtml(diff.explanation)}</p>` : ''}
          <div class="diff-box">
<span class="diff-del">- ${escapeHtml(diff.remove)}</span>
<span class="diff-add">+ ${escapeHtml(diff.add)}</span>
          </div>
          <div style="display:flex; gap:6px;">
            <button class="btn" style="flex:1; justify-content:center;" id="btn-copy-fix">Copy Diff</button>
            <button class="btn btn-primary" style="flex:1; justify-content:center;" id="btn-apply-patch">✦ Apply Fix</button>
          </div>
        </div>
      </div>
    `;

    document.getElementById('btn-inspector-close')?.addEventListener('click', () => {
      this.selectNode(null);
    });

    const latencySlider = document.getElementById('chaos-latency-slider') as HTMLInputElement | null;
    if (latencySlider) {
      latencySlider.oninput = (e) => {
        node.injectedLatency = Number((e.target as HTMLInputElement).value);
        const valEl = document.getElementById('chaos-latency-value');
        if (valEl) valEl.textContent = `+${node.injectedLatency} ms`;
        this.scheduleMetricsUpdate(false);
        this.renderLeftInventory();
        this.render2DSVGWrapper(true);
      };
      latencySlider.onchange = () => {
        this.scheduleMetricsUpdate(true);
        this.renderRightInspector();
        this.renderLeftInventory();
        this.render2DSVGWrapper(true);
      };
    }

    const crashToggle = document.getElementById('chaos-crash-toggle') as HTMLInputElement | null;
    if (crashToggle) {
      crashToggle.onchange = (e) => {
        node.crashed = (e.target as HTMLInputElement).checked;
        this.scheduleMetricsUpdate(true);
        this.renderLeftInventory();
        this.renderRightInspector();
        this.render2DSVGWrapper(true);
      };
    }

    const cbToggle = document.getElementById('chaos-cb-toggle') as HTMLInputElement | null;
    if (cbToggle) {
      cbToggle.onchange = (e) => {
        node.circuitBreaker = (e.target as HTMLInputElement).checked;
        this.scheduleMetricsUpdate(true);
        this.renderLeftInventory();
        this.renderRightInspector();
        this.render2DSVGWrapper(true);
        this.showToast(
          node.circuitBreaker
            ? `Circuit breaker enabled on ${node.label}`
            : 'Circuit breaker disabled'
        );
      };
    }

    document.getElementById('btn-copy-fix')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(diff.add);
      this.showToast('Fix diff copied to clipboard', 'success');
    });

    document.getElementById('btn-apply-patch')?.addEventListener('click', () => {
      node.injectedLatency = 0;
      node.crashed = false;
      node.circuitBreaker = true;
      this.scheduleMetricsUpdate(true);
      this.renderLeftInventory();
      this.renderRightInspector();
      this.render2DSVGWrapper(true);
      this.showToast(`Resilience patch applied to ${node.label}`, 'success');
    });
  }

  private renderAllUI(): void {
    this.applyMetricsToDom();
    this.renderLeftInventory();
    this.renderRightInspector();
    this.updateApiKeyStatus();
  }

  private updateApiKeyStatus(): void {
    // Kairo Cloud and local/custom self-hosted endpoints need no key, so the status dot should show connected.
    const keyless =
      this.apiProvider === 'Local Ollama' ||
      this.apiProvider === 'Kairo Cloud' ||
      (this.apiProvider === 'Hugging Face' && isCustomTrainedEndpoint());
    document
      .getElementById('api-status-dot')
      ?.classList.toggle('connected', Boolean(this.apiKey) || keyless);
  }

  private syncCustomizerControls(): void {
    const app = this.appearance;
    document.querySelectorAll<HTMLButtonElement>('.mat-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mat === app.materialType);
    });

    const setVal = (sliderId: string, labelId: string, val: number, suffix = ''): void => {
      const s = document.getElementById(sliderId) as HTMLInputElement | null;
      const l = document.getElementById(labelId);
      if (s) s.value = String(val);
      if (l) l.textContent = `${val.toFixed(2)}${suffix}`;
    };

    setVal('slider-roughness', 'val-roughness', app.roughness);
    setVal('slider-opacity', 'val-opacity', app.opacity);
    setVal('slider-scale', 'val-scale', app.boxScale, 'x');
    setVal('slider-height', 'val-height', app.boxHeight, 'x');
    setVal('slider-emissive', 'val-emissive', app.emissiveIntensity);
    setVal('slider-light', 'val-light', app.lightIntensity);
    setVal('slider-edge', 'val-edge', app.edgeOpacity);

    const pools = document.getElementById('toggle-pools') as HTMLInputElement | null;
    const icons = document.getElementById('toggle-icons') as HTMLInputElement | null;
    const labels = document.getElementById('toggle-labels') as HTMLInputElement | null;
    if (pools) pools.checked = app.showFloorPools;
    if (icons) icons.checked = app.showIcons;
    if (labels) labels.checked = app.showLabels;
  }

  private bindUIEvents(): void {
    const customizerPopover = document.getElementById('customizer-popover')!;
    const btnToggleCustomizer = document.getElementById('btn-toggle-customizer')!;

    btnToggleCustomizer.onclick = (e) => {
      e.stopPropagation();
      this.customizerOpen = !this.customizerOpen;
      customizerPopover.classList.toggle('open', this.customizerOpen);
      btnToggleCustomizer.classList.toggle('active-btn', this.customizerOpen);
    };

    document.getElementById('btn-close-customizer')!.onclick = () => {
      this.customizerOpen = false;
      customizerPopover.classList.remove('open');
      btnToggleCustomizer.classList.remove('active-btn');
    };

    customizerPopover.addEventListener('click', (e) => e.stopPropagation());

    document.querySelectorAll<HTMLButtonElement>('.mat-btn').forEach((btn) => {
      btn.onclick = () => {
        const key = btn.dataset.mat as MaterialPresetKey | undefined;
        if (!key || !MATERIAL_PRESETS[key]) return;
        const preset = MATERIAL_PRESETS[key];
        this.appearance.materialType = key;
        this.appearance.roughness = preset.roughness;
        this.appearance.opacity = preset.opacity;
        this.appearance.metalness = preset.metalness;
        this.appearance.clearcoat = preset.clearcoat;
        this.appearance.emissiveIntensity = preset.emissive;
        this.appearance.edgeOpacity = preset.edge;
        persistAppearance(this.appearance);
        this.syncCustomizerControls();
        this.threeEngine.updateNodeVisuals();
      };
    });

    const bindSlider = (
      id: string,
      valId: string,
      apply: (val: number) => void,
      suffix = '',
      updateVisuals = true
    ): void => {
      const el = document.getElementById(id) as HTMLInputElement | null;
      if (!el) return;
      el.oninput = (e) => {
        const val = Number((e.target as HTMLInputElement).value);
        apply(val);
        const label = document.getElementById(valId);
        if (label) label.textContent = `${val.toFixed(2)}${suffix}`;
        persistAppearance(this.appearance);
        if (updateVisuals) this.threeEngine.updateNodeVisuals();
      };
    };

    bindSlider('slider-roughness', 'val-roughness', (v) => (this.appearance.roughness = v));
    bindSlider('slider-opacity', 'val-opacity', (v) => (this.appearance.opacity = v));
    bindSlider('slider-scale', 'val-scale', (v) => (this.appearance.boxScale = v), 'x', false);
    bindSlider('slider-height', 'val-height', (v) => (this.appearance.boxHeight = v), 'x', false);
    bindSlider('slider-emissive', 'val-emissive', (v) => (this.appearance.emissiveIntensity = v));
    bindSlider('slider-light', 'val-light', (v) => (this.appearance.lightIntensity = v));
    bindSlider('slider-edge', 'val-edge', (v) => (this.appearance.edgeOpacity = v));

    (document.getElementById('toggle-pools') as HTMLInputElement).onchange = (e) => {
      this.appearance.showFloorPools = (e.target as HTMLInputElement).checked;
      persistAppearance(this.appearance);
      this.threeEngine.updateNodeVisuals();
    };
    (document.getElementById('toggle-icons') as HTMLInputElement).onchange = (e) => {
      this.appearance.showIcons = (e.target as HTMLInputElement).checked;
      persistAppearance(this.appearance);
      this.threeEngine.updateNodeVisuals();
    };
    (document.getElementById('toggle-labels') as HTMLInputElement).onchange = (e) => {
      this.appearance.showLabels = (e.target as HTMLInputElement).checked;
      persistAppearance(this.appearance);
      this.threeEngine.updateNodeVisuals();
    };

    document.getElementById('btn-reset-customizer')!.onclick = () => {
      this.appearance = { ...DEFAULT_CUBE_APPEARANCE };
      persistAppearance(this.appearance);
      this.syncCustomizerControls();
      this.threeEngine.updateNodeVisuals();
      this.showToast('Cube appearance reset to defaults', 'success');
    };

    // Drawers & Resizers
    const leftPanel = document.getElementById('left-panel')!;
    const rightPanel = document.getElementById('right-panel')!;
    const resizerLeft = document.getElementById('resizer-left')!;
    const resizerRight = document.getElementById('resizer-right')!;
    const btnToggleLeft = document.getElementById('btn-toggle-left')!;
    const btnToggleRight = document.getElementById('btn-toggle-right')!;

    leftPanel.addEventListener('animationend', () => leftPanel.classList.remove('panel-intro'), {
      once: true,
    });
    rightPanel.addEventListener('animationend', () => rightPanel.classList.remove('panel-intro'), {
      once: true,
    });

    const setPanelsOpen = (left: boolean, right: boolean): void => {
      leftPanel.classList.remove('panel-intro');
      rightPanel.classList.remove('panel-intro');
      this.leftOpen = left;
      this.rightOpen = right;
      leftPanel.classList.toggle('collapsed', !this.leftOpen);
      resizerLeft.classList.toggle('hidden', !this.leftOpen);
      btnToggleLeft.classList.toggle('active', this.leftOpen);
      rightPanel.classList.toggle('collapsed', !this.rightOpen);
      resizerRight.classList.toggle('hidden', !this.rightOpen);
      btnToggleRight.classList.toggle('active', this.rightOpen);
      this.threeEngine.syncCanvasDuringTransition(360);
    };

    let wasCompactViewport = window.innerWidth <= 820;
    if (wasCompactViewport) {
      setPanelsOpen(false, false);
    }

    window.addEventListener('resize', () => {
      const isCompact = window.innerWidth <= 820;
      if (isCompact && !wasCompactViewport) {
        setPanelsOpen(false, false);
      }
      wasCompactViewport = isCompact;
    });

    btnToggleLeft.onclick = () => {
      leftPanel.classList.remove('panel-intro');
      this.leftOpen = !this.leftOpen;
      leftPanel.classList.toggle('collapsed', !this.leftOpen);
      resizerLeft.classList.toggle('hidden', !this.leftOpen);
      btnToggleLeft.classList.toggle('active', this.leftOpen);
      this.threeEngine.syncCanvasDuringTransition(360);
    };

    btnToggleRight.onclick = () => {
      rightPanel.classList.remove('panel-intro');
      this.rightOpen = !this.rightOpen;
      rightPanel.classList.toggle('collapsed', !this.rightOpen);
      resizerRight.classList.toggle('hidden', !this.rightOpen);
      btnToggleRight.classList.toggle('active', this.rightOpen);
      this.threeEngine.syncCanvasDuringTransition(360);
    };

    const setupPanelResizer = (
      handleEl: HTMLElement,
      panelEl: HTMLElement,
      side: 'left' | 'right'
    ): void => {
      let active = false;
      let startX = 0;
      let startWidth = 0;

      handleEl.addEventListener('mousedown', (e) => {
        e.preventDefault();
        active = true;
        startX = e.clientX;
        startWidth = panelEl.getBoundingClientRect().width;
        handleEl.classList.add('resizing');
        panelEl.classList.add('is-resizing');
        document.body.style.cursor = 'col-resize';
      });

      window.addEventListener('mousemove', (e) => {
        if (!active) return;
        const delta = side === 'left' ? e.clientX - startX : startX - e.clientX;
        const minW = side === 'left' ? 220 : 240;
        const maxW = Math.min(560, window.innerWidth * 0.42);
        const nextWidth = Math.max(minW, Math.min(maxW, startWidth + delta));
        panelEl.style.width = `${nextWidth}px`;
        this.threeEngine.resizeRenderer();
      });

      window.addEventListener('mouseup', () => {
        if (!active) return;
        active = false;
        handleEl.classList.remove('resizing');
        panelEl.classList.remove('is-resizing');
        document.body.style.cursor = '';
        this.threeEngine.resizeRenderer();
      });
    };

    setupPanelResizer(resizerLeft, leftPanel, 'left');
    setupPanelResizer(resizerRight, rightPanel, 'right');

    // Preset switchers
    document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
      btn.onclick = () => {
        const key = btn.dataset.preset as PresetKey | undefined;
        if (key && PRESETS[key]) this.loadPreset(key);
      };
    });

    // Left tabs
    document.querySelectorAll<HTMLButtonElement>('[data-left-tab]').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('[data-left-tab]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const srcPane = document.getElementById('left-tab-source')!;
        const invPane = document.getElementById('left-tab-inventory')!;
        srcPane.style.display = btn.dataset.leftTab === 'source' ? 'flex' : 'none';
        invPane.style.display = btn.dataset.leftTab === 'inventory' ? 'flex' : 'none';
        if (this.viewMode === '3d') this.threeEngine.triggerPopInAnimation();
        else this.render2DSVGWrapper(false);
      };
    });

    document.getElementById('node-search')!.oninput = () => this.renderLeftInventory();

    // 3D <-> 2D View Switch
    const btnViewToggle = document.getElementById('btn-view-toggle')!;
    const threeContainer = document.getElementById('three-container')!;
    const labelsLayer = document.getElementById('labels-layer')!;
    const svgContainer = document.getElementById('svg-container')!;
    const canvasHint = document.getElementById('canvas-hint')!;

    btnViewToggle.onclick = () => {
      if (this.viewSwitchTimeout !== null) {
        window.clearTimeout(this.viewSwitchTimeout);
        this.viewSwitchTimeout = null;
      }

      const prevMode = this.viewMode;
      this.viewMode = prevMode === '3d' ? '2d' : '3d';
      const is2D = this.viewMode === '2d';
      btnViewToggle.classList.toggle('is-2d', is2D);

      if (!is2D) {
        this.transitioning2D = false;
        threeContainer.style.display = 'block';
        labelsLayer.style.display = 'block';
        canvasHint.textContent = 'Drag to orbit • Scroll to zoom • Click any node to inspect';

        this.threeEngine.trigger2DTo3DTransition();
        this.threeEngine.resizeRenderer();

        svgContainer.style.opacity = '0';
        this.viewSwitchTimeout = window.setTimeout(() => {
          if (this.viewMode === '3d') {
            svgContainer.style.display = 'none';
            svgContainer.style.opacity = '1';
          }
        }, 220);
      } else {
        this.transitioning2D = true;
        threeContainer.style.display = 'block';
        labelsLayer.style.display = 'block';
        svgContainer.style.display = 'none';
        svgContainer.style.opacity = '0';
        canvasHint.textContent = '2D Interactive View • Click any node to inspect';

        this.threeEngine.trigger3DTo2DTransition(() => {
          if (this.viewMode !== '2d') return;
          this.render2DSVGWrapper(true);
          svgContainer.style.display = 'block';
          requestAnimationFrame(() => {
            svgContainer.style.opacity = '1';
          });
          this.viewSwitchTimeout = window.setTimeout(() => {
            if (this.viewMode === '2d') {
              this.transitioning2D = false;
              threeContainer.style.display = 'none';
              labelsLayer.style.display = 'none';
            }
          }, 200);
        });
      }
    };

    // Simulation controls
    document.getElementById('btn-play-pause')!.onclick = (e) => {
      this.playing = !this.playing;
      (e.target as HTMLElement).textContent = this.playing ? '❚❚' : '▶';
    };

    const rpsSlider = document.getElementById('rps-slider') as HTMLInputElement;
    rpsSlider.oninput = (e) => {
      this.rps = Number((e.target as HTMLInputElement).value);
      document.getElementById('rps-display')!.textContent = `${this.rps.toLocaleString()} RPS`;
      this.scheduleMetricsUpdate(false);
    };
    rpsSlider.onchange = () => {
      this.scheduleMetricsUpdate(true);
      this.renderLeftInventory();
      this.renderRightInspector();
    };

    document.getElementById('btn-reset-chaos')!.onclick = () => {
      this.graph.nodes.forEach((n) => {
        n.injectedLatency = 0;
        n.crashed = false;
        n.circuitBreaker = false;
        n.cascadedFailure = false;
      });
      this.scheduleMetricsUpdate(true);
      this.renderAllUI();
      this.render2DSVGWrapper(true);
      this.showToast('All chaos injections cleared', 'success');
    };

    // Share & Export
    document.getElementById('btn-share')!.onclick = () => {
      if (this.handlers.onShare) {
        void this.handlers.onShare(this.graph, this.rps);
      } else if (this.presetKey) {
        window.location.hash = `#preset=${this.presetKey}`;
        navigator.clipboard?.writeText(window.location.href);
        this.showToast('Shareable URL hash copied to clipboard', 'success');
      }
    };

    const exportMenu = document.getElementById('export-menu')!;
    document.getElementById('btn-export')!.onclick = (e) => {
      e.stopPropagation();
      exportMenu.classList.toggle('open');
    };

    window.addEventListener('click', () => {
      exportMenu.classList.remove('open');
      if (this.customizerOpen) {
        this.customizerOpen = false;
        customizerPopover.classList.remove('open');
        btnToggleCustomizer.classList.remove('active-btn');
      }
    });

    document.querySelectorAll<HTMLButtonElement>('[data-export]').forEach((btn) => {
      btn.onclick = () => {
        const type = btn.dataset.export || '';
        if (this.handlers.onExport) {
          this.handlers.onExport(type, this.graph, () => {
            if (this.viewMode === '2d') {
              const svgEl = document.querySelector<SVGSVGElement>('#svg-container svg');
              if (svgEl) {
                const container = document.getElementById('svg-container')!;
                const w = Math.max(container.clientWidth || 1200, 600);
                const h = Math.max(container.clientHeight || 800, 400);
                const clone = svgEl.cloneNode(true) as SVGSVGElement;
                clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
                clone.setAttribute('width', String(w));
                clone.setAttribute('height', String(h));
                const svgStr = new XMLSerializer().serializeToString(clone);
                const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgStr)}`;
                return new Promise<string>((resolve) => {
                  const img = new Image();
                  img.onload = () => {
                    const out = document.createElement('canvas');
                    out.width = w;
                    out.height = h;
                    const ctx = out.getContext('2d');
                    if (ctx) {
                      ctx.fillStyle = '#07080c';
                      ctx.fillRect(0, 0, w, h);
                      ctx.drawImage(img, 0, 0, w, h);
                      resolve(out.toDataURL('image/png'));
                    } else {
                      resolve('');
                    }
                  };
                  img.onerror = () => resolve('');
                  img.src = svgUrl;
                });
              }
            }
            this.threeEngine.renderSnapshotFrame();
            return this.threeEngine.getCanvasElement().toDataURL('image/png');
          });
        }
      };
    });

    // Modals
    document.querySelectorAll<HTMLElement>('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.closeModal;
        if (id) this.closeModal(id);
      });
    });

    document.getElementById('btn-open-input')!.onclick = () => this.openModal('modal-input');
    document.getElementById('btn-open-byok')!.onclick = () => {
      (document.getElementById('byok-provider') as HTMLSelectElement).value = this.apiProvider;
      (document.getElementById('byok-key') as HTMLInputElement).value = this.apiKey;
      const rememberEl = document.getElementById('byok-remember') as HTMLInputElement | null;
      if (rememberEl) rememberEl.checked = this.rememberKey;

      const trained = loadStoredTrainedModel();
      const trainedModelEl = document.getElementById(
        'byok-trained-model'
      ) as HTMLInputElement | null;
      if (trainedModelEl) trainedModelEl.value = trained.modelId;
      const trainedEndpointEl = document.getElementById(
        'byok-trained-endpoint'
      ) as HTMLInputElement | null;
      if (trainedEndpointEl) trainedEndpointEl.value = trained.endpointUrl;

      this.openModal('modal-byok');
    };

    document.querySelectorAll<HTMLButtonElement>('[data-input-tab]').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('[data-input-tab]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const tab = btn.dataset.inputTab as 'paste' | 'github' | 'upload';
        this.activeInputTab = tab;
        (['paste', 'github', 'upload'] as const).forEach((t) => {
          document.getElementById(`input-pane-${t}`)!.style.display = tab === t ? 'block' : 'none';
        });
      };
    });

    document.getElementById('input-code-text')!.oninput = (e) => {
      document.getElementById('char-count')!.textContent = String(
        (e.target as HTMLTextAreaElement).value.length
      );
    };

    document.getElementById('input-file-upload')!.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file && this.handlers.onFileUpload) {
        void this.handlers.onFileUpload(file);
      }
    };

    document.getElementById('btn-offline-parse')!.onclick = () => {
      const codeText = (document.getElementById('input-code-text') as HTMLTextAreaElement).value;
      const githubUrl = (document.getElementById('input-github-url') as HTMLInputElement).value;
      if (this.handlers.onOfflineParse) {
        void this.handlers.onOfflineParse(this.activeInputTab, codeText, githubUrl);
      }
    };

    document.getElementById('btn-ai-extract')!.onclick = () => {
      const codeText = (document.getElementById('input-code-text') as HTMLTextAreaElement).value;
      const githubUrl = (document.getElementById('input-github-url') as HTMLInputElement).value;
      if (this.handlers.onAiExtract) {
        void this.handlers.onAiExtract(
          this.activeInputTab,
          codeText,
          githubUrl,
          this.apiProvider,
          this.apiKey
        );
      }
    };

    document.getElementById('byok-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
    });

    document.getElementById('btn-save-key')!.onclick = () => {
      const selectedProvider = (document.getElementById('byok-provider') as HTMLSelectElement)
        .value as ByokProvider;
      this.apiProvider = VALID_PROVIDERS.has(selectedProvider) ? selectedProvider : 'Hugging Face';
      this.apiKey = (document.getElementById('byok-key') as HTMLInputElement).value.trim();
      const rememberEl = document.getElementById('byok-remember') as HTMLInputElement | null;
      this.rememberKey = Boolean(rememberEl?.checked);
      saveStoredByokConfig(this.apiProvider, this.apiKey, this.rememberKey);

      const trainedModelId =
        (document.getElementById('byok-trained-model') as HTMLInputElement | null)?.value.trim() ??
        '';
      const trainedEndpoint =
        (document.getElementById('byok-trained-endpoint') as HTMLInputElement | null)?.value.trim() ??
        '';
      saveStoredTrainedModel(trainedModelId, trainedEndpoint);
      configureTrainedModel({ modelId: trainedModelId, endpointUrl: trainedEndpoint });

      this.updateApiKeyStatus();
      this.closeModal('modal-byok');
      this.showToast(
        this.rememberKey
          ? `Saved ${this.apiProvider} settings in browser storage`
          : `Saved ${this.apiProvider} settings for this session`,
        'success'
      );
    };

    document.getElementById('btn-clear-key')!.onclick = () => {
      this.apiKey = '';
      this.rememberKey = false;
      clearStoredByokConfig();
      (document.getElementById('byok-key') as HTMLInputElement).value = '';
      const rememberEl = document.getElementById('byok-remember') as HTMLInputElement | null;
      if (rememberEl) rememberEl.checked = false;
      this.updateApiKeyStatus();
      this.closeModal('modal-byok');
      this.showToast('API key cleared from session & local storage');
    };
  }
}
