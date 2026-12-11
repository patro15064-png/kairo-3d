import { getNodeStyle } from '../core/presets';
import { escapeHtml } from '../core/securityGuard';
import type { SafeEdge, SafeNode } from '../core/types';

export interface PacketVisualRef {
  edge: SafeEdge;
  t: number;
  phase: number;
  colorHex: number;
}

interface SvgPacketElement {
  el: SVGGElement;
  halo: SVGRectElement | null;
}

let svgPacketEls: SvgPacketElement[] = [];

export function computeSvgViewportMapper(
  nodes: SafeNode[],
  w = 900,
  h = 520
): { mapX: (x: number) => number; mapY: (z: number) => number } {
  let minX = -5.5;
  let maxX = 5.5;
  let minZ = -4.0;
  let maxZ = 4.0;

  for (const n of nodes) {
    const x = n.pos[0];
    const z = n.pos[2];
    if (x - 1.2 < minX) minX = x - 1.2;
    if (x + 1.2 > maxX) maxX = x + 1.2;
    if (z - 0.9 < minZ) minZ = z - 0.9;
    if (z + 0.9 > maxZ) maxZ = z + 0.9;
  }

  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const padX = 72;
  const padY = 32;
  const usableW = w - padX * 2;
  const usableH = h - padY * 2;

  // Preserve exact preset proportions when all nodes lie inside default [-4.3, 4.3] x [-3.1, 3.1]
  if (minX === -5.5 && maxX === 5.5 && minZ === -4.0 && maxZ === 4.0) {
    return {
      mapX: (x: number) => (x + 5.5) * (w / 11),
      mapY: (z: number) => (z + 4) * (h / 8),
    };
  }

  return {
    mapX: (x: number) => padX + ((x - minX) / spanX) * usableW,
    mapY: (z: number) => padY + ((z - minZ) / spanZ) * usableH,
  };
}

export function render2DSVG(
  nodes: SafeNode[],
  edges: SafeEdge[],
  packets: PacketVisualRef[],
  selectedNodeId: string | null,
  onSelectNode: (id: string) => void,
  skipNodePop = false
): void {
  const container = document.getElementById('svg-container');
  if (!container) return;

  const w = 900;
  const h = 520;
  const { mapX, mapY } = computeSvgViewportMapper(nodes, w, h);

  const nodeMap = new Map<string, SafeNode>();
  for (const n of nodes) nodeMap.set(n.id, n);

  const parts: string[] = [];
  parts.push(
    `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" style="background:transparent;">` +
      `<defs>` +
      `<filter id="pulse-glow" x="-80%" y="-80%" width="260%" height="260%">` +
      `<feGaussianBlur stdDeviation="1.4" result="blur" />` +
      `<feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>` +
      `</filter>` +
      `</defs>`
  );

  for (const e of edges) {
    const a = nodeMap.get(e.from);
    const b = nodeMap.get(e.to);
    if (!a || !b) continue;
    const x1 = mapX(a.pos[0]);
    const y1 = mapY(a.pos[2]);
    const x2 = mapX(b.pos[0]);
    const y2 = mapY(b.pos[2]);
    const strokeColor = e.inCycle ? '#f59e0b' : getNodeStyle(a).css;
    const dashAttr = e.inCycle ? 'stroke-dasharray="4 3"' : '';
    parts.push(
      `<g>` +
        `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#cbd5e1" stroke-opacity="0.16" stroke-width="2" stroke-linecap="round" />` +
        `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${strokeColor}" stroke-opacity="${e.inCycle ? '0.52' : '0.28'}" stroke-width="${e.inCycle ? '1.1' : '0.65'}" ${dashAttr} />` +
        `</g>`
    );
  }

  packets.forEach((p, idx) => {
    const a = nodeMap.get(p.edge.from);
    const b = nodeMap.get(p.edge.to);
    if (!a || !b) return;
    const x1 = mapX(a.pos[0]);
    const y1 = mapY(a.pos[2]);
    const x2 = mapX(b.pos[0]);
    const y2 = mapY(b.pos[2]);
    const cx = x1 + (x2 - x1) * p.t;
    const cy = y1 + (y2 - y1) * p.t;
    const angle = Math.atan2(y2 - y1, x2 - x1) * (180 / Math.PI);
    const color = getNodeStyle(a).css;
    parts.push(
      `<g data-svg-pkt="${idx}" transform="translate(${cx.toFixed(1)}, ${cy.toFixed(1)}) rotate(${angle.toFixed(1)})" filter="url(#pulse-glow)">` +
        `<rect class="pkt-halo" x="-5" y="-1.1" width="10" height="2.2" rx="1.1" fill="${color}" fill-opacity="0.45" />` +
        `<rect x="-3" y="-0.65" width="6" height="1.3" rx="0.65" fill="#ffffff" fill-opacity="0.94" />` +
        `</g>`
    );
  });

  nodes.forEach((n, index) => {
    const cx = mapX(n.pos[0]);
    const cy = mapY(n.pos[2]);
    const st = getNodeStyle(n);
    const stroke = selectedNodeId === n.id ? '#f8fafc' : st.css;
    const delayMs = skipNodePop ? 0 : Math.min(index * 45, 500);
    const groupClass = skipNodePop ? 'svg-node-group no-pop' : 'svg-node-group';
    const effLat = n.effectiveLatency ?? n.baseLatency + n.injectedLatency;
    const statusText = n.crashed
      ? 'Crashed'
      : n.cascadedFailure
        ? 'Cascaded'
        : `${effLat}ms • ${escapeHtml(n.protocol)}`;

    parts.push(
      `<g class="${groupClass}" data-select-node="${escapeHtml(n.id)}" style="cursor:pointer; animation-delay:${delayMs}ms;">` +
        `<rect class="svg-node-card" x="${(cx - 62).toFixed(1)}" y="${(cy - 21).toFixed(1)}" width="124" height="42" rx="3" fill="rgba(14, 21, 36, 0.72)" stroke="${stroke}" stroke-opacity="0.72" stroke-width="0.75" />` +
        `<rect x="${(cx - 59).toFixed(1)}" y="${(cy - 18).toFixed(1)}" width="118" height="36" rx="2" fill="none" stroke="${stroke}" stroke-opacity="0.2" stroke-width="0.5" />` +
        `<circle cx="${(cx - 45).toFixed(1)}" cy="${(cy - 2).toFixed(1)}" r="3.5" fill="${st.css}" />` +
        `<text x="${(cx + 5).toFixed(1)}" y="${(cy - 2).toFixed(1)}" fill="#f4f4f5" font-size="11" font-weight="600" text-anchor="middle">${escapeHtml(n.label)}</text>` +
        `<text x="${cx.toFixed(1)}" y="${(cy + 12).toFixed(1)}" fill="#94a3b8" font-size="9.5" text-anchor="middle">${statusText}</text>` +
        `</g>`
    );
  });

  parts.push(`</svg>`);
  container.innerHTML = parts.join('');

  svgPacketEls = Array.from(container.querySelectorAll<SVGGElement>('[data-svg-pkt]')).map((el) => ({
    el,
    halo: el.querySelector<SVGRectElement>('.pkt-halo'),
  }));

  container.onclick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    const group = target?.closest<SVGGElement>('[data-select-node]');
    const nodeId = group?.dataset.selectNode;
    if (nodeId) {
      onSelectNode(nodeId);
    }
  };
}

export function update2DPackets(
  now: number,
  nodes: SafeNode[],
  packets: PacketVisualRef[]
): void {
  if (!svgPacketEls.length) return;
  const w = 900;
  const h = 520;
  const { mapX, mapY } = computeSvgViewportMapper(nodes, w, h);

  const nodeMap = new Map<string, SafeNode>();
  for (const n of nodes) nodeMap.set(n.id, n);

  for (const { el, halo } of svgPacketEls) {
    const idx = Number(el.dataset.svgPkt);
    const p = packets[idx];
    if (!p) continue;
    const a = nodeMap.get(p.edge.from);
    const b = nodeMap.get(p.edge.to);
    if (!a || !b) continue;

    const x1 = mapX(a.pos[0]);
    const y1 = mapY(a.pos[2]);
    const x2 = mapX(b.pos[0]);
    const y2 = mapY(b.pos[2]);
    const cx = x1 + (x2 - x1) * p.t;
    const cy = y1 + (y2 - y1) * p.t;
    const angle = Math.atan2(y2 - y1, x2 - x1) * (180 / Math.PI);
    const shimmer = 0.9 + 0.14 * Math.sin(now * 0.008 + p.phase);

    el.setAttribute(
      'transform',
      `translate(${cx.toFixed(1)}, ${cy.toFixed(1)}) rotate(${angle.toFixed(1)}) scale(${shimmer.toFixed(2)}, 1)`
    );
    if (halo) {
      halo.setAttribute('fill', `#${p.colorHex.toString(16).padStart(6, '0')}`);
    }
  }
}
