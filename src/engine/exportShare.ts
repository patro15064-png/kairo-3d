import LZString from 'lz-string';
import { getRegisteredExportFormats } from '../core/pluginRegistry';
import { PRESETS, type PresetKey } from '../core/presets';
import { normalizeAndValidateGraph, safeJsonParse } from '../core/securityGuard';
import type { SafeExecutionGraph } from '../core/types';

const MAX_UPLOAD_BYTES = 512 * 1024;

export interface SharedPayload {
  name: string;
  rps: number;
  nodes: SafeExecutionGraph['nodes'];
  edges: SafeExecutionGraph['edges'];
}

export type HashRestoreResult =
  | { kind: 'graph'; graph: SafeExecutionGraph; rps?: number }
  | { kind: 'preset'; presetKey: PresetKey }
  | null;

function downloadBlob(filename: string, content: BlobPart, mime: string): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function encodeGraphToHash(graph: SafeExecutionGraph, rps: number): string {
  const payload: SharedPayload = {
    name: graph.name,
    rps,
    nodes: graph.nodes,
    edges: graph.edges,
  };
  const compressed = LZString.compressToEncodedURIComponent(JSON.stringify(payload));
  return `#g=${compressed}`;
}

export async function shareGraphViaUrlHash(
  graph: SafeExecutionGraph,
  rps: number
): Promise<string> {
  const hash = encodeGraphToHash(graph, rps);
  window.history.replaceState(null, '', hash);
  const fullUrl = window.location.href;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(fullUrl);
    }
  } catch {
    // Clipboard access may be blocked in non-focused or headless contexts
  }
  return fullUrl;
}

export function restoreFromLocationHash(hash = window.location.hash): HashRestoreResult {
  if (!hash) return null;

  if (hash.startsWith('#g=')) {
    const encoded = hash.slice(3).trim();
    if (!encoded) return null;
    try {
      const jsonStr = LZString.decompressFromEncodedURIComponent(encoded);
      if (!jsonStr) return null;
      const parsed = safeJsonParse(jsonStr);
      const rpsNum =
        parsed && typeof parsed === 'object'
          ? Number((parsed as Record<string, unknown>).rps)
          : NaN;
      const graph = normalizeAndValidateGraph(parsed, 'Restored from shareable #g= URL');
      return {
        kind: 'graph',
        graph,
        rps: Number.isFinite(rpsNum) ? rpsNum : undefined,
      };
    } catch {
      return null;
    }
  }

  if (hash.startsWith('#preset=')) {
    const key = hash.slice(8).trim() as PresetKey;
    // hasOwnProperty, not `in`: `in` walks the prototype chain, so #preset=constructor
    // would resolve to Object's constructor and crash loadPreset.
    if (Object.prototype.hasOwnProperty.call(PRESETS, key)) {
      return { kind: 'preset', presetKey: key };
    }
  }

  return null;
}

export async function parseUploadedKairoFile(file: File): Promise<SafeExecutionGraph> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds 512 KB limit.');
  }
  const text = await file.text();
  const parsed = safeJsonParse(text);
  return normalizeAndValidateGraph(parsed, text);
}

const MERMAID_RESERVED_IDS = new Set([
  'end',
  'subgraph',
  'graph',
  'flowchart',
  'style',
  'classdef',
  'class',
  'click',
  'direction',
  'linkstyle',
]);

function buildMermaidIdMap(nodes: SafeExecutionGraph['nodes']): Map<string, string> {
  const idMap = new Map<string, string>();
  const used = new Set<string>();

  for (const n of nodes) {
    let safe = n.id.replace(/[^A-Za-z0-9_]/g, '_') || 'node';
    if (MERMAID_RESERVED_IDS.has(safe.toLowerCase()) || /^\d/.test(safe)) {
      safe = `node_${safe}`;
    }
    let candidate = safe;
    let suffix = 2;
    while (used.has(candidate)) {
      candidate = `${safe}_${suffix++}`;
    }
    used.add(candidate);
    idMap.set(n.id, candidate);
  }

  return idMap;
}

export function exportGraphAsMermaid(graph: SafeExecutionGraph): string {
  const lines: string[] = ['graph LR'];
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const mermaidIds = buildMermaidIdMap(graph.nodes);

  for (const n of graph.nodes) {
    const effLat = n.effectiveLatency ?? n.baseLatency + n.injectedLatency;
    const statusSuffix = n.crashed
      ? ' [CRASHED]'
      : n.cascadedFailure
        ? ' [CASCADED]'
        : ` (${effLat}ms)`;
    const safeText = `${n.label}${statusSuffix}`.replace(/"/g, "'");
    const mId = mermaidIds.get(n.id) ?? n.id;
    lines.push(`  ${mId}["${safeText}"]`);
  }

  for (const e of graph.edges) {
    if (!nodeMap.has(e.from) || !nodeMap.has(e.to)) continue;
    const proto = (e.protocol || 'HTTP').replace(/\|/g, '/');
    const cycleTag = e.inCycle ? ' [CYCLE]' : '';
    const fromId = mermaidIds.get(e.from) ?? e.from;
    const toId = mermaidIds.get(e.to) ?? e.to;
    lines.push(`  ${fromId} -->|${proto}${cycleTag}| ${toId}`);
  }

  return lines.join('\n');
}

export function handleExportFormat(
  format: string,
  graph: SafeExecutionGraph,
  getSnapshotDataUrl: () => string | Promise<string>
): void {
  if (format === 'json') {
    const cleanPayload = {
      name: graph.name,
      source: graph.source,
      circularWarning: graph.circularWarning,
      bottleneckHint: graph.bottleneckHint,
      nodes: graph.nodes,
      edges: graph.edges,
    };
    downloadBlob(
      'architecture.kairo.json',
      JSON.stringify(cleanPayload, null, 2),
      'application/json'
    );
    return;
  }

  if (format === 'mermaid') {
    const md = `# ${graph.name}\n\n\`\`\`mermaid\n${exportGraphAsMermaid(graph)}\n\`\`\`\n`;
    downloadBlob('architecture.md', md, 'text/markdown');
    return;
  }

  if (format === 'png') {
    void Promise.resolve(getSnapshotDataUrl()).then((dataUrl) => {
      if (!dataUrl) return;
      const link = document.createElement('a');
      link.download = 'kairo-3d-snapshot.png';
      link.href = dataUrl;
      link.click();
    });
    return;
  }

  const plugin = getRegisteredExportFormats().find((p) => p.id === format);
  if (plugin) {
    const output = plugin.serialize(graph);
    downloadBlob(`architecture.${plugin.extension}`, output, plugin.mimeType);
  }
}
