import type { GlassKey, IconKey, SafeExecutionGraph, SafeNode } from './types';

export interface NodeTypePlugin {
  type: string;
  glass: GlassKey;
  icon: IconKey;
  defaultLatencyMs?: number;
  defaultMaxRps?: number;
}

export type ChaosRuleFn = (graph: SafeExecutionGraph, rps: number) => void;

export interface ParserAdapterPlugin {
  id: string;
  match: (rawInput: string) => boolean;
  parse: (rawInput: string) => SafeExecutionGraph | null;
}

export interface ExportFormatPlugin {
  id: string;
  label: string;
  extension: string;
  mimeType: string;
  serialize: (graph: SafeExecutionGraph) => string | Blob;
}

const nodeTypeRegistry = new Map<string, NodeTypePlugin>();
const chaosRuleRegistry = new Map<string, ChaosRuleFn>();
const parserAdapterRegistry = new Map<string, ParserAdapterPlugin>();
const exportFormatRegistry = new Map<string, ExportFormatPlugin>();

export function registerNodeType(plugin: NodeTypePlugin): void {
  if (!plugin.type.trim()) return;
  nodeTypeRegistry.set(plugin.type.toLowerCase(), plugin);
}

export function getRegisteredNodeType(typeName: string): NodeTypePlugin | undefined {
  return nodeTypeRegistry.get(typeName.toLowerCase());
}

export function applyRegisteredNodeTypeDefaults(node: SafeNode): SafeNode {
  const plugin = getRegisteredNodeType(node.type);
  if (!plugin) return node;
  return {
    ...node,
    glass: plugin.glass,
    icon: plugin.icon,
    baseLatency: plugin.defaultLatencyMs ?? node.baseLatency,
    maxRps: plugin.defaultMaxRps ?? node.maxRps,
  };
}

export function registerChaosRule(id: string, rule: ChaosRuleFn): void {
  if (!id.trim()) return;
  chaosRuleRegistry.set(id, rule);
}

export function getRegisteredChaosRules(): ChaosRuleFn[] {
  return Array.from(chaosRuleRegistry.values());
}

export function registerParserAdapter(adapter: ParserAdapterPlugin): void {
  if (!adapter.id.trim()) return;
  parserAdapterRegistry.set(adapter.id, adapter);
}

export function getRegisteredParserAdapters(): ParserAdapterPlugin[] {
  return Array.from(parserAdapterRegistry.values());
}

export function registerExportFormat(format: ExportFormatPlugin): void {
  if (!format.id.trim()) return;
  exportFormatRegistry.set(format.id, format);
}

export function getRegisteredExportFormats(): ExportFormatPlugin[] {
  return Array.from(exportFormatRegistry.values());
}
