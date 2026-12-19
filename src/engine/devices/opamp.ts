import type { ComponentSpec } from '../../schema/circuit';
import {
  getNodeV,
  nodeIndex,
  stampConductance,
  type DeviceEval,
  type OperatingRegion,
  type StampContext,
} from '../types';

function opampIdeal(
  vDiff: number,
  gain: number,
  vcc: number,
  vee: number
): { vIdeal: number; dVd: number; region: OperatingRegion } {
  const vMid = 0.5 * (vcc + vee);
  const vHalf = Math.max(0.1, 0.5 * (vcc - vee));
  const arg = (gain * vDiff) / vHalf;
  const t = Math.tanh(arg);
  const vIdeal = vMid + vHalf * t;
  // sech^2(arg) safely clamped against Infinity
  const sech2 = Math.abs(arg) > 20 ? 0 : 1 - t * t;
  const dVd = gain * sech2;
  let region: OperatingRegion = 'active';
  if (vIdeal >= vcc - 0.05) region = 'clamped_pos';
  else if (vIdeal <= vee + 0.05) region = 'clamped_neg';
  return { vIdeal, dVd, region };
}

/**
 * Rail-limited differential op-amp using Norton output equivalent.
 * Matches ngspice behavioral B-source with zero extra matrix unknowns.
 * Pins: [in_n, in_p, out]
 */
export function stampOpAmp(
  comp: Extract<ComponentSpec, { type: 'opamp' }>,
  nets: number[],
  ctx: StampContext
): void {
  const [nInN, nInP, nOut] = nets;
  const gain = comp.params.gain ?? 1e4;
  const vcc = comp.params.vcc ?? 15;
  const vee = comp.params.vee ?? -15;
  const rIn = comp.params.rIn ?? 1e7;
  const rOut = comp.params.rOut ?? 50;

  // Input differential resistance
  stampConductance(ctx.mat, nInP, nInN, 1 / rIn);

  const vP = getNodeV(ctx.xCur, nInP);
  const vN = getNodeV(ctx.xCur, nInN);
  const vDiff = vP - vN;
  const { vIdeal, dVd } = opampIdeal(vDiff, gain, vcc, vee);

  const gOut = 1 / rOut;
  const gm = gOut * dVd;

  // Current leaving opamp output pin INTO external circuit:
  //   I_from_opamp = gOut * (vIdeal - vOut)
  // Current entering opamp output pin (KCL row):
  //   I_into_out = gOut * vOut - gm * vP + gm * vN + (-gOut * vIdeal + gm * vDiff)
  const rowOut = nodeIndex(nOut);
  const mat = ctx.mat;
  mat.addA(rowOut, rowOut, gOut);
  mat.addA(rowOut, nodeIndex(nInP), -gm);
  mat.addA(rowOut, nodeIndex(nInN), gm);

  const iEq = -gOut * vIdeal + gm * vDiff;
  mat.addB(rowOut, -iEq);
}

export function evalOpAmp(
  comp: Extract<ComponentSpec, { type: 'opamp' }>,
  nets: number[],
  x: Float64Array
): DeviceEval {
  const [nInN, nInP, nOut] = nets;
  const gain = comp.params.gain ?? 1e4;
  const vcc = comp.params.vcc ?? 15;
  const vee = comp.params.vee ?? -15;
  const rIn = comp.params.rIn ?? 1e7;
  const rOut = comp.params.rOut ?? 50;

  const vP = getNodeV(x, nInP);
  const vN = getNodeV(x, nInN);
  const vOut = getNodeV(x, nOut);
  const vDiff = vP - vN;
  const { vIdeal, region } = opampIdeal(vDiff, gain, vcc, vee);

  const iInP = vDiff / rIn;
  const iInN = -iInP;
  // Positive current entering output pin (so -iOut is sourced out of the op-amp)
  const iOutInto = (vOut - vIdeal) / rOut;
  const iSourced = -iOutInto;

  return {
    voltage: vOut,
    current: iSourced,
    power: vOut * iSourced,
    pinCurrents: [iInN, iInP, iOutInto],
    glow: region === 'active' ? Math.min(1, Math.abs(vOut) / Math.max(1, Math.abs(vcc))) : 1,
    region,
    vControl: vDiff,
  };
}
