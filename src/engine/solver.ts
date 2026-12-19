import type { CircuitSpec, ComponentSpec } from '../schema/circuit';
import { DenseMatrix } from './matrix';
import { extractNetlist, type ExtractedNetlist } from './netlist';
import {
  getNodeV,
  stampConductance,
  type ComponentTrace,
  type DeviceEval,
  type IntegrationMethod,
  type OperatingRegion,
  type SimulationTrace,
  type StampContext,
} from './types';
import {
  evalCapacitor,
  evalInductor,
  evalResistor,
  stampCapacitor,
  stampInductor,
  stampResistor,
} from './devices/passive';
import {
  collectSourceBreakpoints,
  evalCurrentSource,
  evalSwitch,
  evalVoltageSource,
  stampCurrentSource,
  stampSwitch,
  stampVoltageSource,
} from './devices/sources';
import {
  evalBjt,
  evalDiode,
  evalMosfet,
  getDiodeParams,
  stampBjt,
  stampDiode,
  stampMosfet,
} from './devices/semiconductors';
import { evalOpAmp, stampOpAmp } from './devices/opamp';
import { evalBuffer, stampBuffer } from './devices/buffer';
import { WireCurrentSolver } from './wireCurrents';

interface CompiledSystem {
  netlist: ExtractedNetlist;
  totalUnknowns: number;
  auxIndex: Map<string, number>;
  diodeInternalNode: Map<string, number>;
  hasNonlinear: boolean;
  hasReactive: boolean;
  breakpoints: number[];
}

function compileSystem(spec: CircuitSpec, netlist: ExtractedNetlist): CompiledSystem {
  let nextNode = netlist.numNodes + 1;
  const diodeInternalNode = new Map<string, number>();

  for (const comp of netlist.activeComponents) {
    if (comp.type === 'diode' || comp.type === 'led' || comp.type === 'zener') {
      const p = getDiodeParams(comp);
      if (p.rs > 0) {
        diodeInternalNode.set(comp.id, nextNode++);
      }
    } else if (comp.type === 'buffer' && comp.params.clampDiode) {
      diodeInternalNode.set(comp.id, nextNode++);
    }
  }

  const totalNodes = nextNode - 1;
  let nextAux = totalNodes;
  const auxIndex = new Map<string, number>();
  let hasNonlinear = false;
  let hasReactive = false;
  const bpSet = new Set<number>();

  for (const comp of netlist.activeComponents) {
    if (comp.type === 'voltage_source' || comp.type === 'inductor') {
      auxIndex.set(comp.id, nextAux++);
    }
    if (comp.type === 'capacitor' || comp.type === 'inductor') {
      hasReactive = true;
    }
    if (
      comp.type === 'diode' ||
      comp.type === 'led' ||
      comp.type === 'zener' ||
      comp.type === 'bjt' ||
      comp.type === 'mosfet' ||
      comp.type === 'opamp' ||
      comp.type === 'buffer'
    ) {
      hasNonlinear = true;
    }
    if (comp.type === 'voltage_source' || comp.type === 'current_source') {
      for (const bp of collectSourceBreakpoints(comp.params, spec.simulation.duration)) {
        bpSet.add(Number(bp.toPrecision(10)));
      }
    }
    if (comp.type === 'switch' && comp.params.events) {
      for (const ev of comp.params.events) {
        if (ev.t > 0 && ev.t < spec.simulation.duration) {
          bpSet.add(Number(ev.t.toPrecision(10)));
        }
      }
    }
  }

  const breakpoints = Array.from(bpSet).sort((a, b) => a - b);

  return {
    netlist,
    totalUnknowns: nextAux,
    auxIndex,
    diodeInternalNode,
    hasNonlinear,
    hasReactive,
    breakpoints,
  };
}

function stampAll(sys: CompiledSystem, ctx: StampContext): void {
  const { netlist, auxIndex, diodeInternalNode } = sys;
  // Tiny Gmin shunt on every non-ground electrical node for guaranteed conditioning
  for (let nid = 1; nid <= netlist.numNodes; nid++) {
    stampConductance(ctx.mat, nid, 0, 1e-12);
  }
  for (const comp of netlist.activeComponents) {
    const nets = netlist.componentNets.get(comp.id)!;
    switch (comp.type) {
      case 'resistor':
        stampResistor(comp, nets, ctx);
        break;
      case 'capacitor':
        stampCapacitor(comp, nets, ctx);
        break;
      case 'inductor':
        stampInductor(comp, nets, auxIndex.get(comp.id)!, ctx);
        break;
      case 'voltage_source':
        stampVoltageSource(comp, nets, auxIndex.get(comp.id)!, ctx);
        break;
      case 'current_source':
        stampCurrentSource(comp, nets, ctx);
        break;
      case 'switch':
        stampSwitch(comp, nets, ctx);
        break;
      case 'diode':
      case 'led':
      case 'zener':
        stampDiode(comp, nets, diodeInternalNode.get(comp.id) ?? null, ctx);
        break;
      case 'bjt':
        stampBjt(comp, nets, ctx);
        break;
      case 'mosfet':
        stampMosfet(comp, nets, ctx);
        break;
      case 'opamp':
        stampOpAmp(comp, nets, ctx);
        break;
      case 'buffer':
        stampBuffer(comp, nets, diodeInternalNode.get(comp.id) ?? null, ctx);
        break;
      case 'ground':
        break;
    }
  }
}

function evalComponent(
  comp: ComponentSpec,
  sys: CompiledSystem,
  x: Float64Array,
  t: number,
  h: number,
  method: IntegrationMethod,
  prevCapV: Map<string, number>,
  prevCapI: Map<string, number>
): DeviceEval {
  const nets = sys.netlist.componentNets.get(comp.id)!;
  switch (comp.type) {
    case 'resistor':
      return evalResistor(comp, nets, x);
    case 'capacitor':
      return evalCapacitor(comp, nets, x, method, h, prevCapV, prevCapI);
    case 'inductor':
      return evalInductor(comp, nets, sys.auxIndex.get(comp.id)!, x);
    case 'voltage_source':
      return evalVoltageSource(nets, sys.auxIndex.get(comp.id)!, x);
    case 'current_source':
      return evalCurrentSource(comp, nets, x, t);
    case 'switch':
      return evalSwitch(comp, nets, x, t);
    case 'diode':
    case 'led':
    case 'zener':
      return evalDiode(comp, nets, sys.diodeInternalNode.get(comp.id) ?? null, x);
    case 'bjt':
      return evalBjt(comp, nets, x);
    case 'mosfet':
      return evalMosfet(comp, nets, x);
    case 'opamp':
      return evalOpAmp(comp, nets, x);
    case 'buffer':
      return evalBuffer(comp, nets, sys.diodeInternalNode.get(comp.id) ?? null, x);
    case 'ground':
      return { voltage: 0, current: 0, power: 0, pinCurrents: [0], region: 'linear' };
  }
}

function solveNewton(
  sys: CompiledSystem,
  ctx: StampContext,
  maxIter: number,
  absTol: number,
  relTol: number
): boolean {
  const n = sys.totalUnknowns;
  const xNext = new Float64Array(n);
  const startV = new Map(ctx.lastJunctionV);

  for (let iter = 0; iter < maxIter; iter++) {
    ctx.mat.clear();
    ctx.limited = false;
    ctx.firstIter = iter === 0;
    stampAll(sys, ctx);

    const ok = ctx.mat.solve(xNext);
    if (!ok) {
      ctx.lastJunctionV = startV;
      return false;
    }

    let converged = !ctx.limited;
    for (let i = 0; i < n; i++) {
      const diff = Math.abs(xNext[i] - ctx.xCur[i]);
      const tol = absTol + relTol * Math.max(Math.abs(xNext[i]), Math.abs(ctx.xCur[i]));
      if (diff > tol) {
        converged = false;
        break;
      }
    }

    ctx.xCur.set(xNext);
    if (!sys.hasNonlinear || converged) {
      return true;
    }
  }
  ctx.lastJunctionV = startV;
  return false;
}

/** Soft log-compressed current-to-visual-speed mapping (preserves sign & readability from uA to A). */
export function currentToFlowSpeed(amps: number, maxAbsCurrent: number): number {
  const absI = Math.abs(amps);
  if (absI < 1e-7) return 0;
  const ref = Math.max(1e-4, maxAbsCurrent * 0.015);
  const norm = Math.log10(1 + absI / ref) / Math.log10(1 + Math.max(1e-3, maxAbsCurrent) / ref);
  return Math.sign(amps) * Math.max(0.08, Math.min(2.0, norm * 1.4));
}

export function simulateCircuit(spec: CircuitSpec): SimulationTrace {
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const netlist = extractNetlist(spec);
  const sys = compileSystem(spec, netlist);
  const n = sys.totalUnknowns;
  const wireSolver = new WireCurrentSolver(netlist);

  const duration = spec.simulation.duration;
  const baseDt = Math.min(spec.simulation.dt, duration / 10);
  const outputPoints = Math.min(
    2000,
    Math.max(50, spec.simulation.outputPoints ?? Math.min(600, Math.max(240, Math.round(duration / baseDt))))
  );

  const outTimes = new Float64Array(outputPoints);
  for (let i = 0; i < outputPoints; i++) {
    outTimes[i] = (duration * i) / (outputPoints - 1);
  }

  const nodeVoltages: Float64Array[] = [];
  for (let nid = 0; nid <= netlist.numNodes; nid++) {
    nodeVoltages.push(new Float64Array(outputPoints));
  }

  const compTraces = new Map<string, ComponentTrace>();
  for (const comp of netlist.activeComponents) {
    const pinCount = netlist.componentNets.get(comp.id)!.length;
    compTraces.set(comp.id, {
      id: comp.id,
      current: new Float64Array(outputPoints),
      voltage: new Float64Array(outputPoints),
      power: new Float64Array(outputPoints),
      glow: new Float64Array(outputPoints),
      energy: new Float64Array(outputPoints),
      storage: new Float64Array(outputPoints),
      region: new Array<OperatingRegion>(outputPoints).fill('linear'),
      pinCurrents: Array.from({ length: pinCount }, () => new Float64Array(outputPoints)),
    });
  }

  const segmentCurrents: Float64Array[] = Array.from(
    { length: wireSolver.numSegments },
    () => new Float64Array(outputPoints)
  );
  const segmentPhases: Float64Array[] = Array.from(
    { length: wireSolver.numSegments },
    () => new Float64Array(outputPoints)
  );
  const componentPhases = new Map<string, Float64Array>();
  for (const comp of netlist.activeComponents) {
    if (netlist.componentNets.get(comp.id)!.length === 2) {
      componentPhases.set(comp.id, new Float64Array(outputPoints));
    }
  }

  const ctx: StampContext = {
    mat: new DenseMatrix(n),
    xCur: new Float64Array(n),
    xPrev: new Float64Array(n),
    t: 0,
    h: baseDt,
    method: 'dc',
    sourceScale: 1,
    uic: spec.simulation.initialCondition === 'zero',
    prevCapV: new Map(),
    prevCapI: new Map(),
    prevIndV: new Map(),
    prevIndI: new Map(),
    lastJunctionV: new Map(),
    limited: false,
    firstIter: true,
  };

  // Seed initial capacitor voltages & inductor currents
  for (const comp of netlist.activeComponents) {
    if (comp.type === 'capacitor') {
      ctx.prevCapV.set(comp.id, comp.params.initialVoltage ?? 0);
      ctx.prevCapI.set(comp.id, 0);
    } else if (comp.type === 'inductor') {
      ctx.prevIndI.set(comp.id, comp.params.initialCurrent ?? 0);
      ctx.prevIndV.set(comp.id, 0);
    }
  }

  // Initial DC operating point (with source-stepping fallback for tricky nonlinear bias)
  ctx.method = 'dc';
  ctx.t = 0;
  ctx.sourceScale = 1;
  if (!solveNewton(sys, ctx, 60, 1e-6, 1e-4)) {
    ctx.xCur.fill(0);
    ctx.lastJunctionV.clear();
    const steps = 10;
    for (let s = 1; s <= steps; s++) {
      ctx.sourceScale = s / steps;
      solveNewton(sys, ctx, 40, 1e-5, 1e-3);
    }
    ctx.sourceScale = 1;
  }

  // Capture initial state at t=0
  const updateReactiveHistory = (
    x: Float64Array,
    t: number,
    h: number,
    method: IntegrationMethod
  ) => {
    const newCapV = new Map<string, number>();
    const newCapI = new Map<string, number>();
    const newIndV = new Map<string, number>();
    const newIndI = new Map<string, number>();
    for (const comp of netlist.activeComponents) {
      if (comp.type === 'capacitor') {
        const ev = evalComponent(comp, sys, x, t, h, method, ctx.prevCapV, ctx.prevCapI);
        newCapV.set(comp.id, ev.voltage);
        newCapI.set(comp.id, ev.current);
      } else if (comp.type === 'inductor') {
        const ev = evalComponent(comp, sys, x, t, h, method, ctx.prevCapV, ctx.prevCapI);
        newIndV.set(comp.id, ev.voltage);
        newIndI.set(comp.id, ev.current);
      }
    }
    ctx.prevCapV = newCapV;
    ctx.prevCapI = newCapI;
    ctx.prevIndV = newIndV;
    ctx.prevIndI = newIndI;
  };

  ctx.xPrev.set(ctx.xCur);
  updateReactiveHistory(ctx.xCur, 0, 0, 'dc');

  const tmpSegI = new Float64Array(wireSolver.numSegments);
  const tmpPinCurrents = new Map<string, number[]>();

  const recordFrame = (
    frameIdx: number,
    x: Float64Array,
    t: number,
    h: number,
    method: IntegrationMethod
  ) => {
    for (let nid = 1; nid <= netlist.numNodes; nid++) {
      nodeVoltages[nid][frameIdx] = x[nid - 1];
    }
    tmpPinCurrents.clear();
    for (const comp of netlist.activeComponents) {
      const ev = evalComponent(comp, sys, x, t, h, method, ctx.prevCapV, ctx.prevCapI);
      const tr = compTraces.get(comp.id)!;
      tr.voltage[frameIdx] = ev.voltage;
      tr.current[frameIdx] = ev.current;
      tr.power[frameIdx] = ev.power;
      tr.glow[frameIdx] = ev.glow ?? 0;
      tr.energy[frameIdx] = ev.energy ?? 0;
      tr.storage[frameIdx] = ev.charge ?? ev.flux ?? 0;
      tr.region[frameIdx] = ev.region ?? 'linear';
      for (let p = 0; p < ev.pinCurrents.length; p++) {
        tr.pinCurrents[p][frameIdx] = ev.pinCurrents[p];
      }
      tmpPinCurrents.set(comp.id, ev.pinCurrents);
    }
    wireSolver.solveFrame(tmpPinCurrents, tmpSegI);
    for (let s = 0; s < wireSolver.numSegments; s++) {
      segmentCurrents[s][frameIdx] = tmpSegI[s];
    }
  };

  recordFrame(0, ctx.xCur, 0, 0, 'dc');

  // Transient integration loop
  let tCur = 0;
  let nextOut = 1;
  let bpIdx = 0;
  let bdf1Remaining = 2; // Start with 2 BDF1 steps to eliminate startup ringing
  let internalSteps = 0;
  let substeps = 0;
  let hMin = baseDt / 64;
  let hMax = baseDt;
  const savedX = new Float64Array(n);
  const savedJunc = new Map<string, number>();

  while (nextOut < outputPoints) {
    const tOut = outTimes[nextOut];
    while (bpIdx < sys.breakpoints.length && sys.breakpoints[bpIdx] <= tCur + 1e-13) {
      bpIdx++;
    }
    const nextBp = bpIdx < sys.breakpoints.length ? sys.breakpoints[bpIdx] : Infinity;
    const tTarget = Math.min(tOut, nextBp);
    const hWant = tTarget - tCur;

    if (hWant <= 1e-15) {
      if (Math.abs(tTarget - tOut) <= 1e-13) {
        recordFrame(nextOut, ctx.xPrev, tCur, ctx.h, ctx.method);
        nextOut++;
      }
      continue;
    }

    let hStep = Math.min(hWant, hMax);
    let method: IntegrationMethod = bdf1Remaining > 0 ? 'bdf1' : 'trap';
    let accepted = false;
    savedX.set(ctx.xPrev);
    savedJunc.clear();
    ctx.lastJunctionV.forEach((v, k) => savedJunc.set(k, v));

    for (let attempt = 0; attempt < 8; attempt++) {
      ctx.xCur.set(savedX);
      ctx.lastJunctionV = new Map(savedJunc);
      ctx.t = tCur + hStep;
      ctx.h = hStep;
      ctx.method = method;

      if (solveNewton(sys, ctx, 35, 1e-6, 1e-4)) {
        accepted = true;
        break;
      }
      substeps++;
      hStep *= 0.5;
      method = 'bdf1';
      if (hStep < hMin) {
        // Last resort relaxed solve
        ctx.xCur.set(savedX);
        ctx.lastJunctionV = new Map(savedJunc);
        ctx.t = tCur + hMin;
        ctx.h = hMin;
        ctx.method = 'bdf1';
        solveNewton(sys, ctx, 60, 1e-4, 1e-2);
        hStep = Math.min(hWant, hMin);
        accepted = true;
        break;
      }
    }

    if (!accepted) break;

    tCur += hStep;
    internalSteps++;

    // Record output frame if we hit tOut before updating reactive history
    if (Math.abs(tCur - tOut) <= 1e-12 * Math.max(1, duration)) {
      recordFrame(nextOut, ctx.xCur, tCur, hStep, method);
      nextOut++;
    }

    // Track previous discrete states to damp trapezoidal ringing on internal diode/switch transitions
    const prevRegionSnapshot = new Map<string, OperatingRegion>();
    const prevIndSignSnapshot = new Map<string, number>();
    for (const comp of netlist.activeComponents) {
      if (comp.type === 'diode' || comp.type === 'led' || comp.type === 'zener' || comp.type === 'buffer') {
        const evPrev = evalComponent(comp, sys, ctx.xPrev, tCur - hStep, hStep, method, ctx.prevCapV, ctx.prevCapI);
        prevRegionSnapshot.set(comp.id, evPrev.region ?? 'linear');
      } else if (comp.type === 'inductor') {
        const evPrev = evalComponent(comp, sys, ctx.xPrev, tCur - hStep, hStep, method, ctx.prevCapV, ctx.prevCapI);
        prevIndSignSnapshot.set(comp.id, Math.sign(evPrev.current));
      }
    }

    // Advance reactive state
    updateReactiveHistory(ctx.xCur, tCur, hStep, method);
    ctx.xPrev.set(ctx.xCur);
    if (bdf1Remaining > 0) bdf1Remaining--;

    // Trigger 2 damped BDF1 steps right after a breakpoint or diode/buffer/DCM transition
    let stateTransition = false;
    for (const comp of netlist.activeComponents) {
      if (comp.type === 'diode' || comp.type === 'led' || comp.type === 'zener' || comp.type === 'buffer') {
        const evNow = evalComponent(comp, sys, ctx.xCur, tCur, hStep, method, ctx.prevCapV, ctx.prevCapI);
        if (evNow.region !== prevRegionSnapshot.get(comp.id)) {
          stateTransition = true;
          break;
        }
      } else if (comp.type === 'inductor') {
        const evNow = evalComponent(comp, sys, ctx.xCur, tCur, hStep, method, ctx.prevCapV, ctx.prevCapI);
        const sPrev = prevIndSignSnapshot.get(comp.id) ?? 0;
        if (sPrev !== 0 && Math.sign(evNow.current) !== sPrev) {
          stateTransition = true;
          break;
        }
      }
    }
    if (stateTransition || Math.abs(tCur - nextBp) <= 1e-12 * Math.max(1, duration)) {
      bdf1Remaining = 2;
    }
    if (Math.abs(tCur - nextBp) <= 1e-12 * Math.max(1, duration)) {
      bpIdx++;
    }
  }

  // Compute auto voltage range & max absolute current for visualization scaling
  let vMin = 0;
  let vMax = 0;
  for (let nid = 1; nid <= netlist.numNodes; nid++) {
    const arr = nodeVoltages[nid];
    for (let k = 0; k < outputPoints; k++) {
      const v = arr[k];
      if (v < vMin) vMin = v;
      if (v > vMax) vMax = v;
    }
  }
  const absV = Math.max(1, Math.abs(vMin), Math.abs(vMax));
  const voltageRange: [number, number] = spec.simulation.voltageRange ?? [
    vMin < -0.2 ? -absV : 0,
    absV,
  ];

  let maxAbsCurrent = 0;
  for (const tr of compTraces.values()) {
    for (let k = 0; k < outputPoints; k++) {
      const a = Math.abs(tr.current[k]);
      if (a > maxAbsCurrent) maxAbsCurrent = a;
    }
  }
  for (let s = 0; s < wireSolver.numSegments; s++) {
    const arr = segmentCurrents[s];
    for (let k = 0; k < outputPoints; k++) {
      const a = Math.abs(arr[k]);
      if (a > maxAbsCurrent) maxAbsCurrent = a;
    }
  }

  // Pre-compute deterministic cumulative current-dot phases so scrubbing backward reverses smoothly
  const frameNormDt = 1 / Math.max(1, outputPoints - 1);
  for (let s = 0; s < wireSolver.numSegments; s++) {
    const cur = segmentCurrents[s];
    const phase = segmentPhases[s];
    let acc = 0;
    phase[0] = 0;
    for (let k = 1; k < outputPoints; k++) {
      const speed = currentToFlowSpeed(0.5 * (cur[k - 1] + cur[k]), maxAbsCurrent);
      acc += speed * frameNormDt * 18; // ~18 grid units traversed at full speed over timeline
      phase[k] = acc;
    }
  }
  for (const [compId, phase] of componentPhases.entries()) {
    const cur = compTraces.get(compId)!.current;
    let acc = 0;
    phase[0] = 0;
    for (let k = 1; k < outputPoints; k++) {
      const speed = currentToFlowSpeed(0.5 * (cur[k - 1] + cur[k]), maxAbsCurrent);
      acc += speed * frameNormDt * 18;
      phase[k] = acc;
    }
  }

  // Normalize resistor glow relative to peak resistor power in this circuit
  let maxRPower = 0;
  for (const comp of netlist.activeComponents) {
    if (comp.type === 'resistor') {
      const pArr = compTraces.get(comp.id)!.power;
      for (let k = 0; k < outputPoints; k++) {
        if (pArr[k] > maxRPower) maxRPower = pArr[k];
      }
    }
  }
  if (maxRPower > 1e-6) {
    for (const comp of netlist.activeComponents) {
      if (comp.type === 'resistor') {
        const tr = compTraces.get(comp.id)!;
        for (let k = 0; k < outputPoints; k++) {
          tr.glow[k] = Math.max(0, Math.min(1, tr.power[k] / maxRPower));
        }
      }
    }
  }

  // Normalize capacitor/inductor glow relative to peak stored energy
  let maxCEn = 0;
  let maxLEn = 0;
  for (const comp of netlist.activeComponents) {
    if (comp.type === 'capacitor') {
      const e = compTraces.get(comp.id)!.energy;
      for (let k = 0; k < outputPoints; k++) if (e[k] > maxCEn) maxCEn = e[k];
    } else if (comp.type === 'inductor') {
      const e = compTraces.get(comp.id)!.energy;
      for (let k = 0; k < outputPoints; k++) if (e[k] > maxLEn) maxLEn = e[k];
    }
  }
  for (const comp of netlist.activeComponents) {
    if (comp.type === 'capacitor' && maxCEn > 1e-12) {
      const tr = compTraces.get(comp.id)!;
      for (let k = 0; k < outputPoints; k++) tr.glow[k] = Math.sqrt(Math.max(0, tr.energy[k]) / maxCEn);
    } else if (comp.type === 'inductor' && maxLEn > 1e-12) {
      const tr = compTraces.get(comp.id)!;
      for (let k = 0; k < outputPoints; k++) tr.glow[k] = Math.sqrt(Math.max(0, tr.energy[k]) / maxLEn);
    }
  }

  const tEnd = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    netlist,
    times: outTimes,
    nodeVoltages,
    components: compTraces,
    segmentCurrents,
    segmentPhases,
    componentPhases,
    voltageRange,
    maxAbsCurrent,
    solveMs: tEnd - tStart,
    internalSteps,
    substeps,
  };
}

/** Convenience helper returning node voltage vector index for net name (e.g. "V_out", "N1", "GND"). */
export function resolveNetId(netlist: ExtractedNetlist, name: string): number {
  if (name === 'GND' || name === '0') return 0;
  const byLabel = netlist.labelToNet.get(name);
  if (byLabel !== undefined) return byLabel;
  const m = /^N(\d+)$/.exec(name);
  if (m) return Number(m[1]);
  return 0;
}

export function getFrameNodeVoltage(trace: SimulationTrace, netId: number, frame: number): number {
  return netId <= 0 ? 0 : trace.nodeVoltages[netId][frame];
}

export { getNodeV };
