import type { ComponentSpec } from '../../schema/circuit';
import {
  getNodeV,
  nodeIndex,
  stampConductance,
  stampCurrentSource,
  type DeviceEval,
  type StampContext,
} from '../types';

export function stampResistor(
  comp: Extract<ComponentSpec, { type: 'resistor' }>,
  nets: number[],
  ctx: StampContext
): void {
  const g = 1 / comp.params.resistance;
  stampConductance(ctx.mat, nets[0], nets[1], g);
}

export function evalResistor(
  comp: Extract<ComponentSpec, { type: 'resistor' }>,
  nets: number[],
  x: Float64Array
): DeviceEval {
  const vp = getNodeV(x, nets[0]);
  const vn = getNodeV(x, nets[1]);
  const v = vp - vn;
  const i = v / comp.params.resistance;
  const p = v * i;
  return {
    voltage: v,
    current: i,
    power: p,
    pinCurrents: [i, -i],
    region: 'linear',
  };
}

export function stampCapacitor(
  comp: Extract<ComponentSpec, { type: 'capacitor' }>,
  nets: number[],
  ctx: StampContext
): void {
  const C = comp.params.capacitance;
  const [np, nn] = nets;

  if (ctx.method === 'dc') {
    if (ctx.uic && comp.params.initialVoltage !== undefined) {
      // Hold initial voltage strongly during uic setup via tiny resistor to virtual voltage
      const g = 1e6;
      stampConductance(ctx.mat, np, nn, g);
      stampCurrentSource(ctx.mat, np, nn, -g * comp.params.initialVoltage);
    } else {
      // Open circuit in DC operating point (tiny Gmin leak for floating capacitor nodes)
      stampConductance(ctx.mat, np, nn, 1e-12);
    }
    return;
  }

  const vPrev = ctx.prevCapV.get(comp.id) ?? (comp.params.initialVoltage ?? 0);
  const iPrev = ctx.prevCapI.get(comp.id) ?? 0;

  if (ctx.method === 'bdf1') {
    const gEq = C / ctx.h;
    const iEq = -gEq * vPrev; // current from np -> nn = gEq * v - gEq * vPrev
    stampConductance(ctx.mat, np, nn, gEq);
    stampCurrentSource(ctx.mat, np, nn, iEq);
  } else {
    // Trapezoidal: i_n = (2C/h)*(v_n - v_{n-1}) - i_{n-1}
    const gEq = (2 * C) / ctx.h;
    const iEq = -gEq * vPrev - iPrev;
    stampConductance(ctx.mat, np, nn, gEq);
    stampCurrentSource(ctx.mat, np, nn, iEq);
  }
}

export function evalCapacitor(
  comp: Extract<ComponentSpec, { type: 'capacitor' }>,
  nets: number[],
  x: Float64Array,
  method: StampContext['method'],
  h: number,
  prevCapV: Map<string, number>,
  prevCapI: Map<string, number>
): DeviceEval {
  const C = comp.params.capacitance;
  const v = getNodeV(x, nets[0]) - getNodeV(x, nets[1]);
  let i = 0;
  if (method === 'bdf1' && h > 0) {
    const vPrev = prevCapV.get(comp.id) ?? (comp.params.initialVoltage ?? 0);
    i = (C / h) * (v - vPrev);
  } else if (method === 'trap' && h > 0) {
    const vPrev = prevCapV.get(comp.id) ?? (comp.params.initialVoltage ?? 0);
    const iPrev = prevCapI.get(comp.id) ?? 0;
    i = ((2 * C) / h) * (v - vPrev) - iPrev;
  }
  const charge = C * v;
  const energy = 0.5 * C * v * v;
  return {
    voltage: v,
    current: i,
    power: v * i,
    pinCurrents: [i, -i],
    charge,
    energy,
    region: 'linear',
  };
}

export function stampInductor(
  comp: Extract<ComponentSpec, { type: 'inductor' }>,
  nets: number[],
  auxIdx: number,
  ctx: StampContext
): void {
  const L = comp.params.inductance;
  const rSer = comp.params.rSeries ?? 0;
  const ip = nodeIndex(nets[0]);
  const inIdx = nodeIndex(nets[1]);
  const mat = ctx.mat;

  // KCL contributions of inductor branch current i_L (flows np -> nn)
  if (ip >= 0) mat.addA(ip, auxIdx, 1);
  if (inIdx >= 0) mat.addA(inIdx, auxIdx, -1);

  // Branch equation row (auxIdx): v_p - v_n - rEq * i_L = vEq
  if (ip >= 0) mat.addA(auxIdx, ip, 1);
  if (inIdx >= 0) mat.addA(auxIdx, inIdx, -1);

  if (ctx.method === 'dc') {
    if (ctx.uic && comp.params.initialCurrent !== undefined) {
      // Force initial current i_L = I0
      mat.addA(auxIdx, ip, ip >= 0 ? -1 : 0);
      mat.addA(auxIdx, inIdx, inIdx >= 0 ? 1 : 0);
      mat.addA(auxIdx, auxIdx, 1);
      mat.addB(auxIdx, comp.params.initialCurrent);
    } else {
      // DC short with optional parasitic resistance rSeries
      mat.addA(auxIdx, auxIdx, -(rSer > 0 ? rSer : 1e-6));
    }
    return;
  }

  const iPrev = ctx.prevIndI.get(comp.id) ?? (comp.params.initialCurrent ?? 0);
  const vPrev = ctx.prevIndV.get(comp.id) ?? 0;

  if (ctx.method === 'bdf1') {
    // v_n = rSer * i_n + (L/h)*(i_n - i_{n-1})
    const rEq = rSer + L / ctx.h;
    const vEq = -(L / ctx.h) * iPrev;
    mat.addA(auxIdx, auxIdx, -rEq);
    mat.addB(auxIdx, vEq);
  } else {
    // Trapezoidal: v_n - rSer*i_n = (2L/h)*(i_n - i_{n-1}) - (v_{n-1} - rSer*i_{n-1})
    const vLPrev = vPrev - rSer * iPrev;
    const rEq = rSer + (2 * L) / ctx.h;
    const vEq = -((2 * L) / ctx.h) * iPrev - vLPrev;
    mat.addA(auxIdx, auxIdx, -rEq);
    mat.addB(auxIdx, vEq);
  }
}

export function evalInductor(
  comp: Extract<ComponentSpec, { type: 'inductor' }>,
  nets: number[],
  auxIdx: number,
  x: Float64Array
): DeviceEval {
  const L = comp.params.inductance;
  const v = getNodeV(x, nets[0]) - getNodeV(x, nets[1]);
  const i = x[auxIdx];
  const flux = L * i;
  const energy = 0.5 * L * i * i;
  return {
    voltage: v,
    current: i,
    power: v * i,
    pinCurrents: [i, -i],
    flux,
    energy,
    region: 'linear',
  };
}
