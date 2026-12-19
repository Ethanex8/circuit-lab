import type { ComponentSpec } from '../../schema/circuit';
import {
  getNodeV,
  nodeIndex,
  stampConductance,
  stampCurrentSource,
  type DeviceEval,
  type OperatingRegion,
  type StampContext,
} from '../types';

export const VT = 0.025852028; // Thermal voltage kT/q at T = 300 K (26.85 C) matching ngspice default (300.15K)

/**
 * SPICE3 standard PN junction voltage limiter (pnjlim).
 * Prevents exponential overflow during Newton-Raphson iterations.
 */
export function pnjlim(
  vnew: number,
  vold: number,
  vt: number,
  vcrit: number,
  state: { limited: boolean }
): number {
  if (vnew > vcrit && Math.abs(vnew - vold) > vt + vt) {
    state.limited = true;
    if (vold > 0) {
      const arg = 1 + (vnew - vold) / vt;
      if (arg > 0) {
        return vold + vt * Math.log(arg);
      }
      return vcrit;
    }
    return vt * Math.log(vnew / vt);
  }
  return vnew;
}

export interface DiodeDefaults {
  is: number;
  n: number;
  rs: number;
  bv?: number;
}

export function getDiodeParams(
  comp: Extract<ComponentSpec, { type: 'diode' | 'led' | 'zener' }>
): DiodeDefaults {
  if (comp.type === 'led') {
    return {
      is: comp.params.is ?? 1e-21,
      n: comp.params.n ?? 1.9,
      rs: comp.params.rs ?? 2.0,
      bv: comp.params.bv,
    };
  }
  if (comp.type === 'zener') {
    return {
      is: comp.params.is ?? 1e-14,
      n: comp.params.n ?? 1.0,
      rs: comp.params.rs ?? 0.5,
      bv: comp.params.bv ?? 5.1,
    };
  }
  return {
    is: comp.params.is ?? 1e-14,
    n: comp.params.n ?? 1.0,
    rs: comp.params.rs ?? 0.1,
    bv: comp.params.bv,
  };
}

function evalDiodeIV(
  vd: number,
  p: DiodeDefaults
): { i: number; g: number; region: OperatingRegion } {
  const nVt = p.n * VT;
  const maxArg = 38;
  const arg = vd / nVt;
  let i = 0;
  let g = 0;
  let region: OperatingRegion = 'reverse';

  if (arg <= maxArg) {
    const expv = Math.exp(arg);
    i = p.is * (expv - 1);
    g = (p.is / nVt) * expv;
  } else {
    const expMax = Math.exp(maxArg);
    const iMax = p.is * (expMax - 1);
    const gMax = (p.is / nVt) * expMax;
    i = iMax + gMax * (vd - maxArg * nVt);
    g = gMax;
  }

  // Soft reverse Zener breakdown if bv is specified
  if (p.bv !== undefined && p.bv > 0) {
    const vRev = -vd - p.bv;
    const nVtZ = 1.0 * VT;
    if (vRev > -15 * nVtZ) {
      const zArg = Math.min(35, vRev / nVtZ);
      const ibv = 1e-3;
      const expZ = Math.exp(zArg);
      const iZ = -ibv * expZ;
      const gZ = (ibv / nVtZ) * expZ;
      if (vRev > 35 * nVtZ) {
        i += iZ - gZ * (vRev - 35 * nVtZ);
      } else {
        i += iZ;
      }
      g += gZ;
      if (Math.abs(iZ) > 1e-4) {
        region = 'breakdown';
      }
    }
  }

  if (region !== 'breakdown' && vd > 0.3 * p.n) {
    region = 'forward';
  }
  // Minimum conductance floor for matrix stability
  g += 1e-12;
  i += 1e-12 * vd;
  return { i, g, region };
}

export function stampRawDiode(
  idKey: string,
  anodeExt: number,
  cathode: number,
  internalNode: number | null,
  p: DiodeDefaults,
  ctx: StampContext
): void {
  const anodeInt = internalNode !== null ? internalNode : anodeExt;

  // Series resistance from external anode to internal junction anode
  if (internalNode !== null && p.rs > 0) {
    stampConductance(ctx.mat, anodeExt, anodeInt, 1 / p.rs);
  }

  const vRaw = getNodeV(ctx.xCur, anodeInt) - getNodeV(ctx.xCur, cathode);
  const vOld = ctx.lastJunctionV.get(idKey) ?? 0;
  const nVt = p.n * VT;
  const vCrit = nVt * Math.log(nVt / (Math.SQRT2 * p.is));
  let vd = vRaw;
  if (!ctx.firstIter) {
    const flag = { limited: false };
    vd = pnjlim(vRaw, vOld, nVt, vCrit, flag);
    if (p.bv !== undefined && vd < -p.bv + 2 * VT && Math.abs(vRaw - vOld) > 2 * VT) {
      vd = Math.max(vd, vOld - 0.5);
      flag.limited = true;
    }
    if (flag.limited) ctx.limited = true;
  } else {
    vd = Math.max(-100, Math.min(vCrit, vRaw));
  }
  ctx.lastJunctionV.set(idKey, vd);

  const { i, g } = evalDiodeIV(vd, p);
  const iEq = i - g * vd;
  stampConductance(ctx.mat, anodeInt, cathode, g);
  stampCurrentSource(ctx.mat, anodeInt, cathode, iEq);
}

export function evalRawDiode(
  anodeExt: number,
  cathode: number,
  internalNode: number | null,
  p: DiodeDefaults,
  x: Float64Array
): { i: number; region: OperatingRegion; vExt: number } {
  const vExt = getNodeV(x, anodeExt) - getNodeV(x, cathode);
  const anodeInt = internalNode !== null ? internalNode : anodeExt;
  const vd = getNodeV(x, anodeInt) - getNodeV(x, cathode);
  const iv =
    internalNode !== null && p.rs > 0
      ? { i: (getNodeV(x, anodeExt) - getNodeV(x, anodeInt)) / p.rs, region: evalDiodeIV(vd, p).region }
      : evalDiodeIV(vd, p);
  return { i: iv.i, region: iv.region, vExt };
}

export function stampDiode(
  comp: Extract<ComponentSpec, { type: 'diode' | 'led' | 'zener' }>,
  nets: number[],
  internalNode: number | null,
  ctx: StampContext
): void {
  stampRawDiode(`${comp.id}:d`, nets[0], nets[1], internalNode, getDiodeParams(comp), ctx);
}

export function evalDiode(
  comp: Extract<ComponentSpec, { type: 'diode' | 'led' | 'zener' }>,
  nets: number[],
  internalNode: number | null,
  x: Float64Array
): DeviceEval {
  const iv = evalRawDiode(nets[0], nets[1], internalNode, getDiodeParams(comp), x);
  const iAbs = Math.abs(iv.i);
  const glow = Math.max(0, Math.min(1, Math.log10(1 + iAbs / 5e-4) / 2.2));
  return {
    voltage: iv.vExt,
    current: iv.i,
    power: iv.vExt * iv.i,
    pinCurrents: [iv.i, -iv.i],
    glow,
    region: iv.region,
  };
}

function expSafe(arg: number): { val: number; deriv: number } {
  const maxArg = 36;
  if (arg <= maxArg) {
    const e = Math.exp(arg);
    return { val: e, deriv: e };
  }
  const e = Math.exp(maxArg);
  return { val: e * (1 + (arg - maxArg)), deriv: e };
}

export function stampBjt(
  comp: Extract<ComponentSpec, { type: 'bjt' }>,
  nets: number[],
  ctx: StampContext
): void {
  const [nB, nC, nE] = nets;
  const pol = comp.params.polarity === 'npn' ? 1 : -1;
  const is = comp.params.is ?? 1e-14;
  const bf = comp.params.bf ?? 100;
  const br = comp.params.br ?? 1;
  const vaf = comp.params.vaf;
  const vCrit = VT * Math.log(VT / (Math.SQRT2 * is));

  const vB = getNodeV(ctx.xCur, nB);
  const vC = getNodeV(ctx.xCur, nC);
  const vE = getNodeV(ctx.xCur, nE);

  let vbe = pol * (vB - vE);
  let vbc = pol * (vB - vC);
  const kBE = `${comp.id}:be`;
  const kBC = `${comp.id}:bc`;
  const vbeOld = ctx.lastJunctionV.get(kBE) ?? 0;
  const vbcOld = ctx.lastJunctionV.get(kBC) ?? 0;

  if (!ctx.firstIter) {
    const f1 = { limited: false };
    const f2 = { limited: false };
    vbe = pnjlim(vbe, vbeOld, VT, vCrit, f1);
    vbc = pnjlim(vbc, vbcOld, VT, vCrit, f2);
    if (f1.limited || f2.limited) ctx.limited = true;
  } else {
    vbe = Math.max(-50, Math.min(vCrit, vbe));
    vbc = Math.max(-50, Math.min(vCrit, vbc));
  }
  ctx.lastJunctionV.set(kBE, vbe);
  ctx.lastJunctionV.set(kBC, vbc);

  const eF = expSafe(vbe / VT);
  const eR = expSafe(vbc / VT);
  const iF = is * (eF.val - 1);
  const gF = (is / VT) * eF.deriv;
  const iR = is * (eR.val - 1);
  const gR = (is / VT) * eR.deriv;

  const qbInv = vaf && vaf > 0 ? 1 / Math.max(0.5, 1 - vbc / vaf) : 1;
  const dQbInvDvbc = vaf && vaf > 0 && 1 - vbc / vaf > 0.5 ? (qbInv * qbInv) / vaf : 0;

  // Collector, Base, Emitter currents (positive INTO the NPN device; scaled by pol for PNP)
  const iT = (iF - iR) * qbInv;
  const iC = iT - iR / br;
  const iB = iF / bf + iR / br;
  const iE = -iC - iB;

  // Partial derivatives w.r.t. (vbe, vbc)
  const diCdVbe = gF * qbInv;
  const diCdVbc = -gR * qbInv + (iF - iR) * dQbInvDvbc - gR / br;
  const diBdVbe = gF / bf;
  const diBdVbc = gR / br;

  // Convert back to node voltage derivatives (dI_node / dV_B, dV_C, dV_E)
  // vbe = pol*(vB - vE), vbc = pol*(vB - vC), I_node = pol * I_npn
  // So pol*pol cancels cleanly: d(I_node)/dV_j = d(I_npn)/dv * sgn!
  const mat = ctx.mat;
  const rowB = nodeIndex(nB);
  const rowC = nodeIndex(nC);
  const rowE = nodeIndex(nE);
  const colB = nodeIndex(nB);
  const colC = nodeIndex(nC);
  const colE = nodeIndex(nE);

  const gBB = diBdVbe + diBdVbc + 1e-12;
  const gBC = -diBdVbc;
  const gBE = -diBdVbe;
  const gCB = diCdVbe + diCdVbc;
  const gCC = -diCdVbc + 1e-12;
  const gCE = -diCdVbe;
  const gEB = -(gBB + gCB);
  const gEC = -(gBC + gCC);
  const gEE = -(gBE + gCE);

  mat.addA(rowB, colB, gBB);
  mat.addA(rowB, colC, gBC);
  mat.addA(rowB, colE, gBE);
  mat.addA(rowC, colB, gCB);
  mat.addA(rowC, colC, gCC);
  mat.addA(rowC, colE, gCE);
  mat.addA(rowE, colB, gEB);
  mat.addA(rowE, colC, gEC);
  mat.addA(rowE, colE, gEE);

  const iBeq = pol * (iB - (diBdVbe * vbe + diBdVbc * vbc));
  const iCeq = pol * (iC - (diCdVbe * vbe + diCdVbc * vbc));
  const iEeq = pol * (iE + (diBdVbe + diCdVbe) * vbe + (diBdVbc + diCdVbc) * vbc);

  mat.addB(rowB, -iBeq);
  mat.addB(rowC, -iCeq);
  mat.addB(rowE, -iEeq);
}

export function evalBjt(
  comp: Extract<ComponentSpec, { type: 'bjt' }>,
  nets: number[],
  x: Float64Array
): DeviceEval {
  const [nB, nC, nE] = nets;
  const pol = comp.params.polarity === 'npn' ? 1 : -1;
  const is = comp.params.is ?? 1e-14;
  const bf = comp.params.bf ?? 100;
  const br = comp.params.br ?? 1;
  const vaf = comp.params.vaf;

  const vB = getNodeV(x, nB);
  const vC = getNodeV(x, nC);
  const vE = getNodeV(x, nE);
  const vbe = pol * (vB - vE);
  const vbc = pol * (vB - vC);
  const vce = pol * (vC - vE);

  const iF = is * (expSafe(vbe / VT).val - 1);
  const iR = is * (expSafe(vbc / VT).val - 1);
  const qbInv = vaf && vaf > 0 ? 1 / Math.max(0.5, 1 - vbc / vaf) : 1;
  const iC = pol * ((iF - iR) * qbInv - iR / br);
  const iB = pol * (iF / bf + iR / br);
  const iE = -(iC + iB);

  let region: OperatingRegion = 'cutoff';
  if (vbe > 0.45 && vbc < 0.45) {
    region = 'active';
  } else if (vbe > 0.45 && vbc >= 0.45) {
    region = 'saturation';
  } else if (vbc > 0.45 && vbe <= 0.45) {
    region = 'reverse';
  }

  const power = Math.max(0, iC * (vC - vE) + iB * (vB - vE));
  const glow = Math.max(0, Math.min(1, Math.log10(1 + Math.abs(iC) / 1e-4) / 2.2));
  return {
    voltage: vce,
    current: iC,
    power,
    pinCurrents: [iB, iC, iE],
    glow,
    region,
    vControl: vbe,
  };
}

function evalMosfetCore(
  vgs: number,
  vds: number,
  vth: number,
  kp: number,
  lambda: number
): { ids: number; gm: number; gds: number; region: OperatingRegion } {
  // Handle reversed drain-source polarity symmetrically
  if (vds < 0) {
    const vgd = vgs - vds;
    const rev = evalMosfetCore(vgd, -vds, vth, kp, lambda);
    return {
      ids: -rev.ids,
      gm: rev.gm,
      gds: rev.gds + rev.gm,
      region: rev.region,
    };
  }

  const vov = vgs - vth;
  const gOff = 1e-12;
  if (vov <= 0) {
    return { ids: gOff * vds, gm: 0, gds: gOff, region: 'cutoff' };
  }

  if (vds < vov) {
    // Triode (linear) region: Ids = kp * (vov*vds - 0.5*vds^2) * (1 + lambda*vds)
    const mod = 1 + lambda * vds;
    const base = vov * vds - 0.5 * vds * vds;
    const ids = kp * base * mod + gOff * vds;
    const gm = kp * vds * mod;
    const gds = kp * (vov - vds) * mod + kp * base * lambda + gOff;
    return { ids, gm, gds, region: 'triode' };
  }

  // Saturation region: Ids = 0.5 * kp * vov^2 * (1 + lambda*vds)
  const mod = 1 + lambda * vds;
  const base = 0.5 * vov * vov;
  const ids = kp * base * mod + gOff * vds;
  const gm = kp * vov * mod;
  const gds = kp * base * lambda + gOff;
  return { ids, gm, gds, region: 'saturation' };
}

export function stampMosfet(
  comp: Extract<ComponentSpec, { type: 'mosfet' }>,
  nets: number[],
  ctx: StampContext
): void {
  const [nG, nD, nS] = nets;
  const pol = comp.params.polarity === 'nmos' ? 1 : -1;
  const vth = Math.abs(comp.params.vth ?? 2.0);
  const kp = comp.params.kp ?? 0.5;
  const lambda = comp.params.lambda ?? 0.01;

  const vG = getNodeV(ctx.xCur, nG);
  const vD = getNodeV(ctx.xCur, nD);
  const vS = getNodeV(ctx.xCur, nS);

  const vgs = pol * (vG - vS);
  const vds = pol * (vD - vS);

  const { ids, gm, gds } = evalMosfetCore(vgs, vds, vth, kp, lambda);

  // Linearized: I_D_into_drain = pol * ids
  // i_eq = pol * (ids - gm * vgs - gds * vds)
  const iEq = pol * (ids - gm * vgs - gds * vds);

  const rowD = nodeIndex(nD);
  const rowS = nodeIndex(nS);
  const colG = nodeIndex(nG);
  const colD = nodeIndex(nD);
  const colS = nodeIndex(nS);
  const mat = ctx.mat;

  // Drain row
  mat.addA(rowD, colG, gm);
  mat.addA(rowD, colD, gds);
  mat.addA(rowD, colS, -(gm + gds));
  // Source row
  mat.addA(rowS, colG, -gm);
  mat.addA(rowS, colD, -gds);
  mat.addA(rowS, colS, gm + gds);

  // RHS
  mat.addB(rowD, -iEq);
  mat.addB(rowS, iEq);
}

export function evalMosfet(
  comp: Extract<ComponentSpec, { type: 'mosfet' }>,
  nets: number[],
  x: Float64Array
): DeviceEval {
  const [nG, nD, nS] = nets;
  const pol = comp.params.polarity === 'nmos' ? 1 : -1;
  const vth = Math.abs(comp.params.vth ?? 2.0);
  const kp = comp.params.kp ?? 0.5;
  const lambda = comp.params.lambda ?? 0.01;

  const vG = getNodeV(x, nG);
  const vD = getNodeV(x, nD);
  const vS = getNodeV(x, nS);

  const vgs = pol * (vG - vS);
  const vds = pol * (vD - vS);
  const { ids, region } = evalMosfetCore(vgs, vds, vth, kp, lambda);
  const iD = pol * ids;
  const glow = Math.max(0, Math.min(1, Math.log10(1 + Math.abs(iD) / 1e-3) / 2.5));
  return {
    voltage: vds,
    current: iD,
    power: Math.max(0, iD * (vD - vS)),
    pinCurrents: [0, iD, -iD],
    glow,
    region,
    vControl: vgs,
  };
}
