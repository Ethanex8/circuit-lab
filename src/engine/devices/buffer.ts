import type { ComponentSpec } from '../../schema/circuit';
import {
  getNodeV,
  nodeIndex,
  stampConductance,
  type DeviceEval,
  type OperatingRegion,
  type StampContext,
} from '../types';
import { evalRawDiode, stampRawDiode, type DiodeDefaults } from './semiconductors';

export const BUFFER_CLAMP_DIODE_PARAMS: DiodeDefaults = {
  is: 1e-14,
  n: 1.0,
  rs: 10,
};

function bufferTransfer(
  vIn: number,
  vLow: number,
  vHigh: number,
  vThreshold: number,
  gain: number
): { vIdeal: number; dVd: number } {
  const vMid = 0.5 * (vHigh + vLow);
  const vHalf = Math.max(0.1, 0.5 * (vHigh - vLow));
  const arg = (gain * (vIn - vThreshold)) / vHalf;
  const t = Math.tanh(arg);
  const vIdeal = vMid + vHalf * t;
  // sech^2(arg) safely clamped against Infinity
  const sech2 = Math.abs(arg) > 20 ? 0 : 1 - t * t;
  const dVd = gain * sech2;
  return { vIdeal, dVd };
}

/**
 * Digital CMOS logic buffer with smooth tanh transition and optional
 * ESD input ground-clamping diode (anode at GND, cathode at in).
 * Pins: [in, out]
 */
export function stampBuffer(
  comp: Extract<ComponentSpec, { type: 'buffer' }>,
  nets: number[],
  clampInternalNode: number | null,
  ctx: StampContext
): void {
  const [nIn, nOut] = nets;
  const vHigh = comp.params.vHigh ?? 5;
  const vLow = comp.params.vLow ?? 0;
  const vThreshold = comp.params.vThreshold ?? 0.5 * (vHigh + vLow);
  const gain = comp.params.gain ?? 40;
  const rIn = comp.params.rIn ?? 1e8;
  const rOut = comp.params.rOut ?? 50;

  // Input resistance to ground
  stampConductance(ctx.mat, nIn, 0, 1 / rIn);

  // Optional internal ESD clamp diode from GND (anode) to input pin (cathode)
  if (comp.params.clampDiode) {
    stampRawDiode(
      `${comp.id}:clamp`,
      0,
      nIn,
      clampInternalNode,
      BUFFER_CLAMP_DIODE_PARAMS,
      ctx
    );
  }

  const vIn = getNodeV(ctx.xCur, nIn);
  const { vIdeal, dVd } = bufferTransfer(vIn, vLow, vHigh, vThreshold, gain);

  const gOut = 1 / rOut;
  const gm = gOut * dVd;

  // Current entering buffer output pin (KCL row):
  //   I_into_out = gOut * vOut - gm * vIn + (-gOut * vIdeal + gm * vIn)
  const rowOut = nodeIndex(nOut);
  const mat = ctx.mat;
  mat.addA(rowOut, rowOut, gOut);
  mat.addA(rowOut, nodeIndex(nIn), -gm);
  mat.addB(rowOut, gOut * vIdeal - gm * vIn);
}

export function evalBuffer(
  comp: Extract<ComponentSpec, { type: 'buffer' }>,
  nets: number[],
  clampInternalNode: number | null,
  x: Float64Array
): DeviceEval {
  const [nIn, nOut] = nets;
  const vHigh = comp.params.vHigh ?? 5;
  const vLow = comp.params.vLow ?? 0;
  const vThreshold = comp.params.vThreshold ?? 0.5 * (vHigh + vLow);
  const gain = comp.params.gain ?? 40;
  const rIn = comp.params.rIn ?? 1e8;
  const rOut = comp.params.rOut ?? 50;

  const vIn = getNodeV(x, nIn);
  const vOut = getNodeV(x, nOut);
  const { vIdeal } = bufferTransfer(vIn, vLow, vHigh, vThreshold, gain);

  let iIn = vIn / rIn;
  if (comp.params.clampDiode) {
    // Clamp diode flows from GND (0) to nIn, so into the buffer's input pin it is -iClamp
    const clampEval = evalRawDiode(0, nIn, clampInternalNode, BUFFER_CLAMP_DIODE_PARAMS, x);
    iIn -= clampEval.i;
  }

  const iOutInto = (vOut - vIdeal) / rOut;
  const iSourced = -iOutInto;
  const region: OperatingRegion =
    vOut >= vHigh - 0.15 ? 'high' : vOut <= vLow + 0.15 ? 'low' : 'active';
  const glow = Math.max(0, Math.min(1, (vOut - vLow) / Math.max(0.1, vHigh - vLow)));

  return {
    voltage: vOut,
    current: iSourced,
    power: vOut * iSourced,
    pinCurrents: [iIn, iOutInto],
    glow,
    region,
    vControl: vIn - vThreshold,
  };
}
