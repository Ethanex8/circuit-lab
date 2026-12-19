import type { CircuitSpec, ComponentSpec } from '../schema/circuit';
import { coordKey, getComponentWorldPins, type WorldPin } from './pinGeometry';

export interface WireSubSegment {
  id: string;
  wireId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  netId: number;
  length: number;
}

export interface JunctionPoint {
  x: number;
  y: number;
  netId: number;
}

export interface ExtractedNetlist {
  /** Number of non-ground electrical nodes (node IDs are 1..numNodes, 0 is GND). */
  numNodes: number;
  /** Map from coordinate key "x,y" to net ID (0 = ground). */
  coordToNet: Map<string, number>;
  /** Map from net label name to net ID. */
  labelToNet: Map<string, number>;
  /** Map from net ID to preferred display name (label name or "N1", "0" for GND). */
  netNames: string[];
  /** Map from component ID to array of pin net IDs (indexed by pinIndex). */
  componentNets: Map<string, number[]>;
  /** All world pins indexed for inspection. */
  componentPins: Map<string, WorldPin[]>;
  /** Split orthogonal wire sub-segments ready for rendering and KCL current solve. */
  segments: WireSubSegment[];
  /** Explicit junction dots where >= 3 connections meet. */
  junctions: JunctionPoint[];
  /** Components excluding ground symbols. */
  activeComponents: ComponentSpec[];
  /** Ground node coordinates. */
  groundCoords: Array<[number, number]>;
}

class UnionFind {
  private parent = new Map<string, string>();

  add(x: string): void {
    if (!this.parent.has(x)) {
      this.parent.set(x, x);
    }
  }

  find(x: string): string {
    this.add(x);
    let root = x;
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root)!;
    }
    let cur = x;
    while (cur !== root) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }

  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) {
      this.parent.set(ra, rb);
    }
  }

  keys(): string[] {
    return Array.from(this.parent.keys());
  }
}

interface RawSegment {
  wireId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function pointStrictlyInsideOrthogonalSegment(
  px: number,
  py: number,
  s: RawSegment
): boolean {
  if (s.x1 === s.x2) {
    if (px !== s.x1) return false;
    const minY = Math.min(s.y1, s.y2);
    const maxY = Math.max(s.y1, s.y2);
    return py > minY && py < maxY;
  }
  if (s.y1 === s.y2) {
    if (py !== s.y1) return false;
    const minX = Math.min(s.x1, s.x2);
    const maxX = Math.max(s.x1, s.x2);
    return px > minX && px < maxX;
  }
  // Diagonal segment fallback (collinearity test)
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const cross = (px - s.x1) * dy - (py - s.y1) * dx;
  if (cross !== 0) return false;
  const dot = (px - s.x1) * dx + (py - s.y1) * dy;
  return dot > 0 && dot < dx * dx + dy * dy;
}

/**
 * Extract electrical nets and split wire sub-segments directly from schematic geometry.
 * Crossing wires do NOT connect unless a wire endpoint, component pin, or net label
 * lands directly on the intersection.
 */
export function extractNetlist(spec: CircuitSpec): ExtractedNetlist {
  const uf = new UnionFind();
  const componentPins = new Map<string, WorldPin[]>();
  const terminalCoords = new Set<string>();
  const groundCoords: Array<[number, number]> = [];
  const activeComponents: ComponentSpec[] = [];

  // 1. Collect component pins
  for (const comp of spec.components) {
    const pins = getComponentWorldPins(comp);
    componentPins.set(comp.id, pins);
    for (const pin of pins) {
      const k = coordKey(pin.x, pin.y);
      terminalCoords.add(k);
      uf.add(k);
    }
    if (comp.type === 'ground') {
      groundCoords.push([pins[0].x, pins[0].y]);
    } else {
      activeComponents.push(comp);
    }
  }

  // 2. Collect raw wire segments & endpoints
  const rawSegments: RawSegment[] = [];
  for (const wire of spec.wires) {
    for (let i = 0; i < wire.points.length - 1; i++) {
      const [x1, y1] = wire.points[i];
      const [x2, y2] = wire.points[i + 1];
      if (x1 === x2 && y1 === y2) continue;
      rawSegments.push({ wireId: wire.id, x1, y1, x2, y2 });
      const k1 = coordKey(x1, y1);
      const k2 = coordKey(x2, y2);
      terminalCoords.add(k1);
      terminalCoords.add(k2);
      uf.add(k1);
      uf.add(k2);
    }
  }

  // 3. Collect net labels
  for (const nl of spec.netLabels) {
    const k = coordKey(nl.x, nl.y);
    terminalCoords.add(k);
    uf.add(k);
  }

  // 4. Split segments at terminal points (T-junctions & pin drops on wires)
  const terminalPoints: Array<[number, number]> = Array.from(terminalCoords).map((k) => {
    const [xs, ys] = k.split(',');
    return [Number(xs), Number(ys)];
  });

  const splitRaw: RawSegment[] = [];
  for (const s of rawSegments) {
    const splits: Array<[number, number]> = [
      [s.x1, s.y1],
      [s.x2, s.y2],
    ];
    for (const [px, py] of terminalPoints) {
      if (pointStrictlyInsideOrthogonalSegment(px, py, s)) {
        splits.push([px, py]);
      }
    }
    splits.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
    // Deduplicate sorted points
    const unique: Array<[number, number]> = [];
    for (const p of splits) {
      const prev = unique[unique.length - 1];
      if (!prev || prev[0] !== p[0] || prev[1] !== p[1]) {
        unique.push(p);
      }
    }
    for (let i = 0; i < unique.length - 1; i++) {
      splitRaw.push({
        wireId: s.wireId,
        x1: unique[i][0],
        y1: unique[i][1],
        x2: unique[i + 1][0],
        y2: unique[i + 1][1],
      });
    }
  }

  // 5. Deduplicate overlapping identical sub-segments
  const seenSeg = new Set<string>();
  const uniqueRaw: RawSegment[] = [];
  for (const s of splitRaw) {
    const a = coordKey(s.x1, s.y1);
    const b = coordKey(s.x2, s.y2);
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (!seenSeg.has(key)) {
      seenSeg.add(key);
      uniqueRaw.push(s);
    }
  }

  // 6. Union sub-segment endpoints
  for (const s of uniqueRaw) {
    uf.union(coordKey(s.x1, s.y1), coordKey(s.x2, s.y2));
  }

  // 7. Union identical net label names
  const labelFirstCoord = new Map<string, string>();
  for (const nl of spec.netLabels) {
    const k = coordKey(nl.x, nl.y);
    const prev = labelFirstCoord.get(nl.name);
    if (prev) {
      uf.union(prev, k);
    } else {
      labelFirstCoord.set(nl.name, k);
    }
    if (nl.name === 'GND' || nl.name === '0') {
      groundCoords.push([nl.x, nl.y]);
    }
  }

  // 8. Union all ground symbols together
  const groundRoots = new Set<string>();
  for (let i = 0; i < groundCoords.length; i++) {
    const k = coordKey(groundCoords[i][0], groundCoords[i][1]);
    if (i > 0) {
      uf.union(coordKey(groundCoords[0][0], groundCoords[0][1]), k);
    }
  }
  if (groundCoords.length > 0) {
    groundRoots.add(uf.find(coordKey(groundCoords[0][0], groundCoords[0][1])));
  }

  // 9. Assign integer net IDs (0 = GND, 1..N = sorted deterministic order)
  const allRoots = new Set<string>();
  for (const k of uf.keys()) {
    allRoots.add(uf.find(k));
  }
  const rootToNet = new Map<string, number>();
  for (const gr of groundRoots) {
    rootToNet.set(gr, 0);
  }
  const nonGroundRoots = Array.from(allRoots)
    .filter((r) => !groundRoots.has(r))
    .sort();
  let nextNet = 1;
  for (const r of nonGroundRoots) {
    rootToNet.set(r, nextNet++);
  }
  const numNodes = nextNet - 1;

  const coordToNet = new Map<string, number>();
  for (const k of uf.keys()) {
    coordToNet.set(k, rootToNet.get(uf.find(k)) ?? 0);
  }

  // 10. Assign net names
  const netNames: string[] = new Array(numNodes + 1);
  netNames[0] = 'GND';
  for (let i = 1; i <= numNodes; i++) {
    netNames[i] = `N${i}`;
  }
  const labelToNet = new Map<string, number>();
  for (const nl of spec.netLabels) {
    const nid = coordToNet.get(coordKey(nl.x, nl.y))!;
    labelToNet.set(nl.name, nid);
    if (nid > 0) {
      netNames[nid] = nl.name;
    }
  }

  // 11. Build componentNets map
  const componentNets = new Map<string, number[]>();
  for (const comp of spec.components) {
    const pins = componentPins.get(comp.id)!;
    componentNets.set(
      comp.id,
      pins.map((p) => coordToNet.get(coordKey(p.x, p.y))!)
    );
  }

  // 12. Build final wire sub-segments
  const segments: WireSubSegment[] = uniqueRaw.map((s, idx) => {
    const netId = coordToNet.get(coordKey(s.x1, s.y1))!;
    const length = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    return {
      id: `seg_${idx}`,
      wireId: s.wireId,
      x1: s.x1,
      y1: s.y1,
      x2: s.x2,
      y2: s.y2,
      netId,
      length,
    };
  });

  // 13. Count degree at each coordinate to place explicit junction dots
  const degree = new Map<string, number>();
  const bump = (x: number, y: number) => {
    const k = coordKey(x, y);
    degree.set(k, (degree.get(k) ?? 0) + 1);
  };
  for (const s of segments) {
    bump(s.x1, s.y1);
    bump(s.x2, s.y2);
  }
  for (const comp of spec.components) {
    for (const pin of componentPins.get(comp.id)!) {
      bump(pin.x, pin.y);
    }
  }
  const junctions: JunctionPoint[] = [];
  for (const [k, deg] of degree.entries()) {
    if (deg >= 3) {
      const [xs, ys] = k.split(',');
      junctions.push({
        x: Number(xs),
        y: Number(ys),
        netId: coordToNet.get(k)!,
      });
    }
  }

  return {
    numNodes,
    coordToNet,
    labelToNet,
    netNames,
    componentNets,
    componentPins,
    segments,
    junctions,
    activeComponents,
    groundCoords,
  };
}
