export type GlassKey =
  | 'SoftMint'
  | 'SoftPeriwinkle'
  | 'SoftLavender'
  | 'SoftCoral'
  | 'SoftButter'
  | 'SoftSeafoam'
  | 'SoftDustyRose';

export type IconKey =
  | 'user'
  | 'gateway'
  | 'lock'
  | 'card'
  | 'bank'
  | 'queue'
  | 'db'
  | 'cpu';

export type MaterialPresetKey = 'matte-glass' | 'obsidian' | 'crystal' | 'alloy';

export type ByokProvider =
  | 'Kairo Cloud'
  | 'OpenAI'
  | 'OpenRouter'
  | 'Groq'
  | 'Hugging Face'
  | 'Adaption'
  | 'Local Ollama';

export interface SuggestedDiff {
  remove: string;
  add: string;
  explanation?: string;
}

export interface SafeNode {
  id: string;
  label: string;
  type: string;
  glass: GlassKey;
  icon: IconKey;
  protocol: string;
  baseLatency: number;         // clamped 1..10000 ms
  maxRps?: number;             // default 2500
  pos: [number, number, number];
  injectedLatency: number;     // 0..2000 ms
  crashed: boolean;
  circuitBreaker: boolean;
  cascadedFailure?: boolean;   // computed dynamically by graphEngine
  effectiveLatency?: number;   // computed dynamically by graphEngine
  suggestedDiff?: SuggestedDiff;
}

export interface SafeEdge {
  from: string;
  to: string;
  protocol: string;
  inCycle?: boolean;           // computed dynamically by Tarjan SCC
}

export interface SafeExecutionGraph {
  name: string;
  source: string;
  circularWarning: string | null;
  bottleneckHint: string;
  nodes: SafeNode[];
  edges: SafeEdge[];
}

export interface GlassPaletteEntry {
  bodyHex: number;
  tintHex: number;
  edgeHex: number;
  lightHex: number;
  css: string;
  glow: string;
}

export interface NodeVisualStyle extends GlassPaletteEntry {
  state: 'healthy' | 'slow' | 'crashed' | 'cascaded';
}

export interface MaterialPreset {
  roughness: number;
  opacity: number;
  metalness: number;
  clearcoat: number;
  emissive: number;
  edge: number;
}

export interface AppearanceConfig {
  materialType: MaterialPresetKey;
  roughness: number;
  opacity: number;
  metalness: number;
  clearcoat: number;
  boxScale: number;
  boxHeight: number;
  emissiveIntensity: number;
  lightIntensity: number;
  edgeOpacity: number;
  showFloorPools: boolean;
  showIcons: boolean;
  showLabels: boolean;
}

export interface ByokConfig {
  provider: ByokProvider;
  apiKey: string;
}

export interface SimulationSummary {
  p95Latency: number;
  throughput: number;
  activeBottlenecks: number;
  crashedCount: number;
  cascadedCount: number;
  slowCount: number;
  criticalPathIds: string[];
}
