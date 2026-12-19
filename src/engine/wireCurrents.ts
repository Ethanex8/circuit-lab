import { CachedLU } from './matrix';
import { coordKey } from './pinGeometry';
import type { ExtractedNetlist, WireSubSegment } from './netlist';

interface NetWireGraph {
  netId: number;
  vertices: string[];
  vertexIndex: Map<string, number>;
  /** Index of reference vertex (potential=0) in this connected component. */
  refIndices: number[];
  /** Maps local active vertex idx -> compact solver idx (or -1 if reference). */
  toActive: Int32Array;
  lu: CachedLU | null;
  edges: Array<{
    segIndex: number;
    u: number;
    v: number;
    length: number;
    conductance: number;
  }>;
  rhs: Float64Array;
  pot: Float64Array;
}

/**
 * Solve exact Kirchhoff's Current Law (minimum-energy resistive wire graph)
 * for every individual wire sub-segment on every electrical net.
 */
export class WireCurrentSolver {
  private graphs: NetWireGraph[] = [];
  private coordToCompPins = new Map<string, Array<{ compId: string; pinIdx: number }>>();
  readonly numSegments: number;

  constructor(netlist: ExtractedNetlist) {
    this.numSegments = netlist.segments.length;

    // Index which component pins sit at each grid coordinate
    for (const comp of netlist.activeComponents) {
      const pins = netlist.componentPins.get(comp.id)!;
      for (let i = 0; i < pins.length; i++) {
        const k = coordKey(pins[i].x, pins[i].y);
        if (!this.coordToCompPins.has(k)) this.coordToCompPins.set(k, []);
        this.coordToCompPins.get(k)!.push({ compId: comp.id, pinIdx: i });
      }
    }

    // Group wire sub-segments by netId
    const segsByNet = new Map<number, Array<{ seg: WireSubSegment; segIndex: number }>>();
    for (let i = 0; i < netlist.segments.length; i++) {
      const seg = netlist.segments[i];
      if (!segsByNet.has(seg.netId)) segsByNet.set(seg.netId, []);
      segsByNet.get(seg.netId)!.push({ seg, segIndex: i });
    }

    for (const [netId, items] of segsByNet.entries()) {
      const vertexIndex = new Map<string, number>();
      const vertices: string[] = [];
      const ensure = (k: string): number => {
        const existing = vertexIndex.get(k);
        if (existing !== undefined) return existing;
        const idx = vertices.length;
        vertices.push(k);
        vertexIndex.set(k, idx);
        return idx;
      };

      const edges = items.map(({ seg, segIndex }) => {
        const u = ensure(coordKey(seg.x1, seg.y1));
        const v = ensure(coordKey(seg.x2, seg.y2));
        const len = Math.max(0.1, seg.length);
        return { segIndex, u, v, length: len, conductance: 1 / len };
      });

      const V = vertices.length;
      if (V <= 1) continue;

      // Find connected components inside this net (e.g. if connected by matching netLabels)
      const adj: number[][] = Array.from({ length: V }, () => []);
      for (const e of edges) {
        adj[e.u].push(e.v);
        adj[e.v].push(e.u);
      }
      const seen = new Uint8Array(V);
      const refIndices: number[] = [];
      for (let i = 0; i < V; i++) {
        if (seen[i]) continue;
        refIndices.push(i);
        const stack = [i];
        seen[i] = 1;
        while (stack.length > 0) {
          const cur = stack.pop()!;
          for (const nxt of adj[cur]) {
            if (!seen[nxt]) {
              seen[nxt] = 1;
              stack.push(nxt);
            }
          }
        }
      }

      const toActive = new Int32Array(V);
      toActive.fill(-1);
      const refSet = new Set(refIndices);
      let activeCount = 0;
      for (let i = 0; i < V; i++) {
        if (!refSet.has(i)) {
          toActive[i] = activeCount++;
        }
      }

      let lu: CachedLU | null = null;
      if (activeCount > 0) {
        const lap = new Float64Array(activeCount * activeCount);
        for (const e of edges) {
          const au = toActive[e.u];
          const av = toActive[e.v];
          const g = e.conductance;
          if (au >= 0) lap[au * activeCount + au] += g;
          if (av >= 0) lap[av * activeCount + av] += g;
          if (au >= 0 && av >= 0) {
            lap[au * activeCount + av] -= g;
            lap[av * activeCount + au] -= g;
          }
        }
        lu = new CachedLU(activeCount, lap);
      }

      this.graphs.push({
        netId,
        vertices,
        vertexIndex,
        refIndices,
        toActive,
        lu,
        edges,
        rhs: new Float64Array(activeCount),
        pot: new Float64Array(activeCount),
      });
    }
  }

  /**
   * Given pin currents (positive INTO device) for every active component at one frame,
   * write exact signed wire segment currents (x1,y1 -> x2,y2) into outCurrents.
   */
  solveFrame(
    pinCurrentsByComp: Map<string, number[]>,
    outCurrents: Float64Array
  ): void {
    outCurrents.fill(0);
    for (const g of this.graphs) {
      if (!g.lu || !g.lu.valid) continue;
      g.rhs.fill(0);
      for (let vi = 0; vi < g.vertices.length; vi++) {
        const ai = g.toActive[vi];
        if (ai < 0) continue;
        const k = g.vertices[vi];
        const pinsHere = this.coordToCompPins.get(k);
        if (!pinsHere) continue;
        // Net injection FROM devices INTO wire vertex = -sum(pinCurrents entering devices)
        let inject = 0;
        for (const p of pinsHere) {
          const arr = pinCurrentsByComp.get(p.compId);
          if (arr) inject -= arr[p.pinIdx] ?? 0;
        }
        g.rhs[ai] = inject;
      }
      g.lu.solve(g.rhs, g.pot);
      for (const e of g.edges) {
        const au = g.toActive[e.u];
        const av = g.toActive[e.v];
        const phiU = au >= 0 ? g.pot[au] : 0;
        const phiV = av >= 0 ? g.pot[av] : 0;
        outCurrents[e.segIndex] = e.conductance * (phiU - phiV);
      }
    }
  }
}
