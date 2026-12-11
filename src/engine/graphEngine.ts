import { getRegisteredChaosRules } from '../core/pluginRegistry';
import type { SafeExecutionGraph, SafeNode, SimulationSummary } from '../core/types';

function findCyclePathInScc(
  sccIds: string[],
  adj: Map<string, string[]>
): string[] {
  const sccSet = new Set(sccIds);
  const start = sccIds[0];
  if (!start) return [];

  // BFS from start's neighbors inside the SCC to find shortest closed cycle back to start
  const parent = new Map<string, string>();
  const queue: string[] = [];
  for (const next of adj.get(start) ?? []) {
    if (sccSet.has(next)) {
      if (next === start) return [start, start];
      parent.set(next, start);
      queue.push(next);
    }
  }

  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const next of adj.get(curr) ?? []) {
      if (!sccSet.has(next)) continue;
      if (next === start) {
        const path: string[] = [start];
        let cursor: string | undefined = curr;
        const rev: string[] = [];
        while (cursor && cursor !== start) {
          rev.push(cursor);
          cursor = parent.get(cursor);
        }
        rev.reverse();
        path.push(...rev, start);
        return path;
      }
      if (!parent.has(next)) {
        parent.set(next, curr);
        queue.push(next);
      }
    }
  }

  return [...sccIds, start];
}

export function analyzeAndSimulateGraph(
  graph: SafeExecutionGraph,
  rps: number
): SimulationSummary {
  const nodes = graph.nodes;
  const edges = graph.edges;

  const nodeMap = new Map<string, SafeNode>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    nodeMap.set(n.id, n);
    adj.set(n.id, []);
  }
  for (const e of edges) {
    e.inCycle = false;
    if (nodeMap.has(e.from) && nodeMap.has(e.to)) {
      adj.get(e.from)!.push(e.to);
    }
  }

  // 1. Tarjan's Strongly Connected Components (Cycle Detection)
  let tarjanIndex = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  const strongConnect = (v: string): void => {
    indices.set(v, tarjanIndex);
    lowlink.set(v, tarjanIndex);
    tarjanIndex++;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component: string[] = [];
      while (stack.length > 0) {
        const w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
        if (w === v) break;
      }
      sccs.push(component);
    }
  };

  for (const n of nodes) {
    if (!indices.has(n.id)) {
      strongConnect(n.id);
    }
  }

  const nodeToScc = new Map<string, number>();
  sccs.forEach((comp, sccIdx) => {
    for (const id of comp) {
      nodeToScc.set(id, sccIdx);
    }
  });

  const cyclicSccs = sccs.filter((comp) => comp.length >= 2);
  if (cyclicSccs.length > 0) {
    const cyclicSccIndices = new Set<number>();
    cyclicSccs.forEach((comp) => {
      const idx = nodeToScc.get(comp[0]);
      if (idx !== undefined) cyclicSccIndices.add(idx);
    });

    for (const e of edges) {
      const sFrom = nodeToScc.get(e.from);
      const sTo = nodeToScc.get(e.to);
      if (sFrom !== undefined && sFrom === sTo && cyclicSccIndices.has(sFrom)) {
        e.inCycle = true;
      }
    }

    const cycleIds = findCyclePathInScc(cyclicSccs[0], adj);
    const cycleLabels = cycleIds.map((id) => nodeMap.get(id)?.label ?? id);
    const extraCycles = cyclicSccs.length > 1 ? ` (+${cyclicSccs.length - 1} more)` : '';
    graph.circularWarning = `Cycle detected: ${cycleLabels.join(' → ')}${extraCycles}`;
  } else {
    graph.circularWarning = null;
  }

  // 2. M/M/1 Queueing & Effective Node Latency
  for (const n of nodes) {
    const capRps = Math.max(100, n.maxRps ?? 2500);
    const utilization = Math.min(0.96, Math.max(0, rps) / capRps);
    const queueFactor = 1 / (1 - utilization * 0.65);
    const cbDampen = n.circuitBreaker ? 0.55 : 1.0;
    n.effectiveLatency = Math.round((n.baseLatency + n.injectedLatency) * queueFactor * cbDampen);
    n.cascadedFailure = false;
  }

  // 3. Downstream Cascading Blast Radius (BFS)
  const bfsQueue: string[] = [];
  for (const n of nodes) {
    if (n.crashed || n.injectedLatency >= 500) {
      bfsQueue.push(n.id);
    }
  }

  while (bfsQueue.length > 0) {
    const uId = bfsQueue.shift()!;
    for (const vId of adj.get(uId) ?? []) {
      const vNode = nodeMap.get(vId);
      if (!vNode) continue;
      if (!vNode.crashed && !vNode.circuitBreaker && !vNode.cascadedFailure) {
        vNode.cascadedFailure = true;
        bfsQueue.push(vId);
      }
    }
  }

  // Allow registered chaos rule plugins to annotate/adjust state
  for (const rule of getRegisteredChaosRules()) {
    rule(graph, rps);
  }

  // 4. Critical Path Method (CPM) on Condensed SCC DAG
  const sccCount = sccs.length;
  const sccWeights = new Array<number>(sccCount).fill(0);
  const sccAdj: Array<Set<number>> = Array.from({ length: sccCount }, () => new Set<number>());
  const sccInDeg = new Array<number>(sccCount).fill(0);

  sccs.forEach((comp, sccIdx) => {
    let w = 0;
    for (const id of comp) {
      w += nodeMap.get(id)?.effectiveLatency ?? 0;
    }
    sccWeights[sccIdx] = w;
  });

  for (const e of edges) {
    const uScc = nodeToScc.get(e.from);
    const vScc = nodeToScc.get(e.to);
    if (uScc !== undefined && vScc !== undefined && uScc !== vScc) {
      if (!sccAdj[uScc].has(vScc)) {
        sccAdj[uScc].add(vScc);
        sccInDeg[vScc]++;
      }
    }
  }

  const dp = [...sccWeights];
  const prevScc = new Array<number>(sccCount).fill(-1);
  const topoQueue: number[] = [];
  for (let i = 0; i < sccCount; i++) {
    if (sccInDeg[i] === 0) topoQueue.push(i);
  }

  while (topoQueue.length > 0) {
    const u = topoQueue.shift()!;
    for (const v of sccAdj[u]) {
      const candidate = dp[u] + sccWeights[v];
      if (candidate > dp[v]) {
        dp[v] = candidate;
        prevScc[v] = u;
      }
      sccInDeg[v]--;
      if (sccInDeg[v] === 0) topoQueue.push(v);
    }
  }

  let maxPathLatency = 0;
  let endScc = -1;
  for (let i = 0; i < sccCount; i++) {
    if (dp[i] >= maxPathLatency) {
      maxPathLatency = dp[i];
      endScc = i;
    }
  }

  const criticalPathIds: string[] = [];
  const criticalSccChain: number[] = [];
  let cur = endScc;
  while (cur !== -1) {
    criticalSccChain.push(cur);
    cur = prevScc[cur];
  }
  criticalSccChain.reverse();
  for (const sIdx of criticalSccChain) {
    criticalPathIds.push(...sccs[sIdx]);
  }

  const p95Latency = Math.round(maxPathLatency * 1.15);

  let crashedCount = 0;
  let cascadedCount = 0;
  let slowCount = 0;
  for (const n of nodes) {
    if (n.crashed) {
      crashedCount++;
    } else if (n.cascadedFailure) {
      cascadedCount++;
    } else if (n.injectedLatency > 0 || (n.effectiveLatency ?? n.baseLatency) > 140) {
      slowCount++;
    }
  }

  const activeBottlenecks = crashedCount + cascadedCount + slowCount;
  const throughput = Math.max(
    0,
    Math.min(
      100,
      100 -
        crashedCount * 28 -
        cascadedCount * 12 -
        slowCount * 4 -
        (rps > 4000 ? 3 : 0)
    )
  );

  return {
    p95Latency,
    throughput,
    activeBottlenecks,
    crashedCount,
    cascadedCount,
    slowCount,
    criticalPathIds,
  };
}
