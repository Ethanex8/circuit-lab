import type { OperatingRegion, SimulationTrace } from '../engine/types';
import { getFrameNodeVoltage, resolveNetId } from '../engine/solver';
import type { ProbeSpec } from '../schema/circuit';

const SI_PREFIXES: Array<{ exp: number; sym: string }> = [
  { exp: 9, sym: 'G' },
  { exp: 6, sym: 'M' },
  { exp: 3, sym: 'k' },
  { exp: 0, sym: '' },
  { exp: -3, sym: 'm' },
  { exp: -6, sym: 'µ' },
  { exp: -9, sym: 'n' },
  { exp: -12, sym: 'p' },
];

export function formatSI(value: number, unit: string, decimals = 2): string {
  if (!Number.isFinite(value)) return `— ${unit}`;
  const abs = Math.abs(value);
  if (abs === 0) return `0${unit ? ' ' + unit : ''}`;
  for (const p of SI_PREFIXES) {
    const thresh = Math.pow(10, p.exp);
    if (abs >= thresh * 0.9995 || p.exp === -12) {
      const scaled = value / thresh;
      const d = Math.abs(scaled) >= 100 ? Math.max(0, decimals - 2) : Math.abs(scaled) >= 10 ? Math.max(0, decimals - 1) : decimals;
      return `${scaled.toFixed(d)}${unit || p.sym ? ' ' + p.sym + unit : ''}`;
    }
  }
  return `${value.toFixed(decimals)} ${unit}`.trim();
}

export function formatTime(sec: number): string {
  if (sec === 0) return '0 s';
  return formatSI(sec, 's', 2);
}

/**
 * Interpolate voltage color from a diverging perceptual ramp:
 *   -V -> coral-red (#f43f5e)
 *    0 -> neutral slate (#64748b dark / #475569 light)
 *   +V -> emerald (#10b981) -> bright cyan (#22d3ee)
 */
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function rgb(r: number, g: number, b: number): string {
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

export function voltageToColor(
  voltage: number,
  range: [number, number],
  theme: 'dark' | 'light'
): string {
  const maxMag = Math.max(0.5, Math.abs(range[0]), Math.abs(range[1]));
  const norm = Math.max(-1, Math.min(1, voltage / maxMag));

  const zero = theme === 'dark' ? [100, 116, 139] : [100, 116, 139];
  const negMid = theme === 'dark' ? [239, 68, 68] : [220, 38, 38];
  const negMax = theme === 'dark' ? [251, 113, 133] : [190, 18, 60];
  const posMid = theme === 'dark' ? [16, 185, 129] : [5, 150, 105];
  const posMax = theme === 'dark' ? [34, 211, 238] : [2, 132, 199];

  if (norm >= 0) {
    if (norm < 0.6) {
      const t = norm / 0.6;
      return rgb(lerp(zero[0], posMid[0], t), lerp(zero[1], posMid[1], t), lerp(zero[2], posMid[2], t));
    }
    const t = (norm - 0.6) / 0.4;
    return rgb(lerp(posMid[0], posMax[0], t), lerp(posMid[1], posMax[1], t), lerp(posMid[2], posMax[2], t));
  }
  const a = -norm;
  if (a < 0.6) {
    const t = a / 0.6;
    return rgb(lerp(zero[0], negMid[0], t), lerp(zero[1], negMid[1], t), lerp(zero[2], negMid[2], t));
  }
  const t = (a - 0.6) / 0.4;
  return rgb(lerp(negMid[0], negMax[0], t), lerp(negMid[1], negMax[1], t), lerp(negMid[2], negMax[2], t));
}

export function sampleProbeSeries(
  trace: SimulationTrace,
  probe: ProbeSpec
): Float64Array {
  const n = trace.times.length;
  const out = new Float64Array(n);
  if (probe.kind === 'nodeVoltage') {
    const nid = resolveNetId(trace.netlist, probe.target);
    for (let i = 0; i < n; i++) out[i] = getFrameNodeVoltage(trace, nid, i);
  } else if (probe.kind === 'diffVoltage' && probe.targetNeg) {
    const np = resolveNetId(trace.netlist, probe.target);
    const nn = resolveNetId(trace.netlist, probe.targetNeg);
    for (let i = 0; i < n; i++) {
      out[i] = getFrameNodeVoltage(trace, np, i) - getFrameNodeVoltage(trace, nn, i);
    }
  } else if (probe.kind === 'branchCurrent') {
    const ct = trace.components.get(probe.target);
    if (ct) out.set(ct.current);
  } else if (probe.kind === 'power') {
    const ct = trace.components.get(probe.target);
    if (ct) out.set(ct.power);
  }
  return out;
}

export function regionBadge(region: OperatingRegion): { short: string; color: string } | null {
  switch (region) {
    case 'cutoff':
      return { short: 'OFF', color: '#64748b' };
    case 'active':
      return { short: 'ACT', color: '#10b981' };
    case 'saturation':
      return { short: 'SAT', color: '#f59e0b' };
    case 'triode':
      return { short: 'TRI', color: '#06b6d4' };
    case 'forward':
      return { short: 'ON', color: '#10b981' };
    case 'breakdown':
      return { short: 'ZNR', color: '#f43f5e' };
    case 'clamped_pos':
      return { short: '+RAIL', color: '#f43f5e' };
    case 'clamped_neg':
      return { short: '−RAIL', color: '#f43f5e' };
    case 'open':
      return { short: 'OPEN', color: '#64748b' };
    case 'closed':
      return { short: 'CLOSED', color: '#10b981' };
    case 'high':
      return { short: 'HIGH', color: '#10b981' };
    case 'low':
      return { short: 'LOW', color: '#64748b' };
    default:
      return null;
  }
}

export function unitForProbe(probe: ProbeSpec): string {
  if (probe.kind === 'branchCurrent') return 'A';
  if (probe.kind === 'power') return 'W';
  return 'V';
}
