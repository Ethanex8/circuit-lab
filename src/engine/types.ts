import type { ExtractedNetlist } from './netlist';
import type { DenseMatrix } from './matrix';

export type IntegrationMethod = 'dc' | 'bdf1' | 'trap';

export type OperatingRegion =
  | 'linear'
  | 'open'
  | 'closed'
  | 'forward'
  | 'reverse'
  | 'breakdown'
  | 'cutoff'
  | 'active'
  | 'saturation'
  | 'triode'
  | 'clamped_pos'
  | 'clamped_neg'
  | 'high'
  | 'low';

export interface StampContext {
  mat: DenseMatrix;
  /** Current Newton-Raphson iteration unknown vector. */
  xCur: Float64Array;
  /** Accepted unknown vector from previous time step (t_{n-1}). */
  xPrev: Float64Array;
  /** Current simulation time t_n. */
  t: number;
  /** Step size h = t_n - t_{n-1}. */
  h: number;
  /** Integration method for this step. */
  method: IntegrationMethod;
  /** Source scaling factor for DC source-stepping (0..1). */
  sourceScale: number;
  /** Whether current Newton step is using initial condition (uic / t=0). */
  uic: boolean;
  /** Previous capacitor voltages & inductor currents keyed by device id. */
  prevCapV: Map<string, number>;
  prevCapI: Map<string, number>;
  prevIndV: Map<string, number>;
  prevIndI: Map<string, number>;
  /** Last limited junction voltages for pnjlim damping. */
  lastJunctionV: Map<string, number>;
  /** Signals to NR loop that a junction voltage was limited (so don't prematurely accept). */
  limited: boolean;
  /** Flag whether this is the very first NR iteration of a step. */
  firstIter: boolean;
}

export interface DeviceEval {
  /** Signed terminal current (for 2-pin: pin0->pin1; for 3-pin: collector/drain/out current). */
  current: number;
  /** Primary voltage (V_p - V_n for 2-pin; V_out for opamp; V_ce/V_ds for transistors). */
  voltage: number;
  /** Instantaneous power dissipated (>0 absorbs, <0 supplies). */
  power: number;
  /** Currents flowing FROM the device INTO each pin? No: pinCurrents[i] is current flowing INTO the device at pin i. */
  pinCurrents: number[];
  /** Optional physical learning state. */
  charge?: number;
  flux?: number;
  energy?: number;
  glow?: number;
  region?: OperatingRegion;
  vControl?: number;
}

export interface ComponentTrace {
  id: string;
  current: Float64Array;
  voltage: Float64Array;
  power: Float64Array;
  /** Optional normalized animation glow (0..1). */
  glow: Float64Array;
  /** Optional stored energy (J) for C/L. */
  energy: Float64Array;
  /** Optional stored charge (C) or flux (Wb). */
  storage: Float64Array;
  /** Optional operating region per frame. */
  region: OperatingRegion[];
  /** Optional per-pin currents entering device at each frame (used for KCL checks & tooltips). */
  pinCurrents: Float64Array[];
}

export interface SimulationTrace {
  netlist: ExtractedNetlist;
  times: Float64Array;
  /** nodeVoltages[netId][frame], netId=0 is all zeros (GND). */
  nodeVoltages: Float64Array[];
  /** Map from componentId -> ComponentTrace. */
  components: Map<string, ComponentTrace>;
  /** segmentCurrents[segIdx][frame], signed from (x1,y1) -> (x2,y2). */
  segmentCurrents: Float64Array[];
  /** Cumulative deterministic dot animation phase per segment [segIdx][frame]. */
  segmentPhases: Float64Array[];
  /** Cumulative deterministic dot animation phase per 2-pin component [compId -> Float64Array]. */
  componentPhases: Map<string, Float64Array>;
  /** Auto-computed voltage range for color scaling. */
  voltageRange: [number, number];
  /** Peak absolute current across wires/components (A) for dot scaling. */
  maxAbsCurrent: number;
  /** Solve wall-clock time in ms. */
  solveMs: number;
  /** Total accepted internal solver steps (including adaptive substeps). */
  internalSteps: number;
  /** Number of fallback/substep events. */
  substeps: number;
}

export function nodeIndex(netId: number): number {
  return netId - 1; // 0 (GND) -> -1 (ignored by addA/addB)
}

export function getNodeV(x: Float64Array, netId: number): number {
  return netId <= 0 ? 0 : x[netId - 1];
}

export function stampConductance(
  mat: DenseMatrix,
  n1: number,
  n2: number,
  g: number
): void {
  const i1 = nodeIndex(n1);
  const i2 = nodeIndex(n2);
  if (i1 >= 0) mat.addA(i1, i1, g);
  if (i2 >= 0) mat.addA(i2, i2, g);
  if (i1 >= 0 && i2 >= 0) {
    mat.addA(i1, i2, -g);
    mat.addA(i2, i1, -g);
  }
}

export function stampCurrentSource(
  mat: DenseMatrix,
  nFrom: number,
  nTo: number,
  current: number
): void {
  // Current flows FROM nFrom TO nTo inside element (leaves nFrom, enters nTo)
  mat.addB(nodeIndex(nFrom), -current);
  mat.addB(nodeIndex(nTo), current);
}
