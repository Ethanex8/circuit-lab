import type { ComponentSpec, SourceParams } from '../../schema/circuit';
import {
  getNodeV,
  nodeIndex,
  stampConductance,
  type DeviceEval,
  type StampContext,
} from '../types';

/**
 * Evaluate a time-varying waveform source at time t.
 * Shared between the MNA solver and the ngspice netlist exporter so both match identically.
 */
export function evaluateWaveform(params: SourceParams, t: number): number {
  switch (params.waveform) {
    case 'dc':
      return params.dc ?? 0;

    case 'sine': {
      const dc = params.dc ?? 0;
      const amp = params.amplitude ?? 1;
      const freq = params.frequency ?? 1000;
      const phaseRad = ((params.phase ?? 0) * Math.PI) / 180;
      return dc + amp * Math.sin(2 * Math.PI * freq * t + phaseRad);
    }

    case 'step': {
      const vLow = params.vLow ?? 0;
      const vHigh = params.vHigh ?? 5;
      const td = params.delay ?? 0;
      const tr = params.riseTime ?? 1e-6;
      if (t <= td) return vLow;
      if (t >= td + tr) return vHigh;
      return vLow + (vHigh - vLow) * ((t - td) / tr);
    }

    case 'pulse':
    case 'pwm': {
      const vLow = params.vLow ?? 0;
      const vHigh = params.vHigh ?? 5;
      const td = params.delay ?? 0;
      const per = params.period ?? (params.frequency ? 1 / params.frequency : 1e-3);
      const tr = params.riseTime ?? Math.min(1e-6, per * 0.005);
      const tf = params.fallTime ?? tr;
      const pw =
        params.waveform === 'pwm'
          ? Math.max(0, per * (params.dutyCycle ?? 0.5) - 0.5 * (tr + tf))
          : params.pulseWidth ?? per * 0.5;

      if (t <= td) return vLow;
      const local = (t - td) % per;
      if (local < tr) return vLow + (vHigh - vLow) * (local / tr);
      if (local < tr + pw) return vHigh;
      if (local < tr + pw + tf) return vHigh - (vHigh - vLow) * ((local - tr - pw) / tf);
      return vLow;
    }

    case 'am': {
      const dc = params.dc ?? 0;
      const amp = params.amplitude ?? 1;
      const fc = params.frequency ?? 25000;
      const fm = params.modFrequency ?? 1000;
      const m = params.modIndex ?? 0.6;
      const td = params.delay ?? 0;
      if (t < td) return dc;
      const dt = t - td;
      return dc + amp * (1 + m * Math.sin(2 * Math.PI * fm * dt)) * Math.sin(2 * Math.PI * fc * dt);
    }
  }
}

/**
 * Collect exact edge/discontinuity timestamps inside (0, duration] so the solver hits
 * every edge cleanly and applies BDF1 damping after sharp corners.
 */
export function collectSourceBreakpoints(
  params: SourceParams,
  duration: number
): number[] {
  const pts: number[] = [];
  if (params.waveform === 'step') {
    const td = params.delay ?? 0;
    const tr = params.riseTime ?? 1e-6;
    if (td > 0 && td < duration) pts.push(td);
    if (td + tr > 0 && td + tr < duration) pts.push(td + tr);
  } else if (params.waveform === 'pulse' || params.waveform === 'pwm') {
    const td = params.delay ?? 0;
    const per = params.period ?? (params.frequency ? 1 / params.frequency : 1e-3);
    const tr = params.riseTime ?? Math.min(1e-6, per * 0.005);
    const tf = params.fallTime ?? tr;
    const pw =
      params.waveform === 'pwm'
        ? Math.max(0, per * (params.dutyCycle ?? 0.5) - 0.5 * (tr + tf))
        : params.pulseWidth ?? per * 0.5;

    const maxPeriods = Math.min(2000, Math.ceil((duration - td) / per) + 1);
    for (let k = 0; k < maxPeriods; k++) {
      const base = td + k * per;
      if (base > duration) break;
      const edges = [base, base + tr, base + tr + pw, base + tr + pw + tf];
      for (const e of edges) {
        if (e > 0 && e < duration) pts.push(e);
      }
    }
  }
  return pts;
}

export function stampVoltageSource(
  comp: Extract<ComponentSpec, { type: 'voltage_source' }>,
  nets: number[],
  auxIdx: number,
  ctx: StampContext
): void {
  const ip = nodeIndex(nets[0]);
  const inIdx = nodeIndex(nets[1]);
  const mat = ctx.mat;
  const val =
    ctx.method === 'dc'
      ? evaluateWaveform(comp.params, 0) * ctx.sourceScale
      : evaluateWaveform(comp.params, ctx.t);

  if (ip >= 0) {
    mat.addA(ip, auxIdx, 1);
    mat.addA(auxIdx, ip, 1);
  }
  if (inIdx >= 0) {
    mat.addA(inIdx, auxIdx, -1);
    mat.addA(auxIdx, inIdx, -1);
  }
  mat.addB(auxIdx, val);
}

export function evalVoltageSource(
  nets: number[],
  auxIdx: number,
  x: Float64Array
): DeviceEval {
  const v = getNodeV(x, nets[0]) - getNodeV(x, nets[1]);
  const i = x[auxIdx]; // passive sign convention: current into + pin
  return {
    voltage: v,
    current: i,
    power: v * i,
    pinCurrents: [i, -i],
    region: 'linear',
  };
}

export function stampCurrentSource(
  comp: Extract<ComponentSpec, { type: 'current_source' }>,
  nets: number[],
  ctx: StampContext
): void {
  const val =
    ctx.method === 'dc'
      ? evaluateWaveform(comp.params, 0) * ctx.sourceScale
      : evaluateWaveform(comp.params, ctx.t);
  // Positive current flows from pin 0 (p) -> pin 1 (n) inside the source
  ctx.mat.addB(nodeIndex(nets[0]), -val);
  ctx.mat.addB(nodeIndex(nets[1]), val);
}

export function evalCurrentSource(
  comp: Extract<ComponentSpec, { type: 'current_source' }>,
  nets: number[],
  x: Float64Array,
  t: number
): DeviceEval {
  const v = getNodeV(x, nets[0]) - getNodeV(x, nets[1]);
  const i = evaluateWaveform(comp.params, t);
  return {
    voltage: v,
    current: i,
    power: v * i,
    pinCurrents: [i, -i],
    region: 'linear',
  };
}

export function isSwitchClosedAt(
  comp: Extract<ComponentSpec, { type: 'switch' }>,
  t: number
): boolean {
  let closed = comp.params.initialClosed;
  const events = comp.params.events;
  if (!events || events.length === 0) return closed;
  const sorted = [...events].sort((a, b) => a.t - b.t);
  for (const ev of sorted) {
    if (t >= ev.t - 1e-15) {
      closed = ev.closed;
    } else {
      break;
    }
  }
  return closed;
}

export function stampSwitch(
  comp: Extract<ComponentSpec, { type: 'switch' }>,
  nets: number[],
  ctx: StampContext
): void {
  const tEval = ctx.method === 'dc' ? 0 : ctx.t;
  const closed = isSwitchClosedAt(comp, tEval);
  const r = closed ? comp.params.rOn ?? 0.01 : comp.params.rOff ?? 1e8;
  stampConductance(ctx.mat, nets[0], nets[1], 1 / r);
}

export function evalSwitch(
  comp: Extract<ComponentSpec, { type: 'switch' }>,
  nets: number[],
  x: Float64Array,
  t: number
): DeviceEval {
  const closed = isSwitchClosedAt(comp, t);
  const r = closed ? comp.params.rOn ?? 0.01 : comp.params.rOff ?? 1e8;
  const v = getNodeV(x, nets[0]) - getNodeV(x, nets[1]);
  const i = v / r;
  return {
    voltage: v,
    current: i,
    power: v * i,
    pinCurrents: [i, -i],
    region: closed ? 'closed' : 'open',
  };
}
