import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateCircuit } from '../src/engine/validate';
import { getFrameNodeVoltage, resolveNetId, simulateCircuit } from '../src/engine/solver';
import type { CircuitSpec, ProbeSpec } from '../src/schema/circuit';
import { toSpiceNetlist } from './toSpiceNetlist';

function sampleProbeFromTrace(
  spec: CircuitSpec,
  probe: ProbeSpec,
  trace: ReturnType<typeof simulateCircuit>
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
  void spec;
  return out;
}

function parseWrdata(filePath: string): { times: number[]; cols: number[][] } {
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error(`ngspice wrdata produced too few rows (${lines.length})`);
  }
  const times: number[] = [];
  const cols: number[][] = [];
  let startIdx = 0;
  // Skip header row if first token is non-numeric
  const firstTok = lines[0].trim().split(/\s+/)[0];
  if (Number.isNaN(Number(firstTok))) {
    startIdx = 1;
  }
  for (let li = startIdx; li < lines.length; li++) {
    const nums = lines[li].trim().split(/\s+/).map(Number);
    if (nums.length < 2 || nums.some((v) => !Number.isFinite(v))) continue;
    times.push(nums[0]);
    for (let c = 1; c < nums.length; c++) {
      if (!cols[c - 1]) cols[c - 1] = [];
      cols[c - 1].push(nums[c]);
    }
  }
  return { times, cols };
}

function interpAt(xs: number[], ys: number[], t: number): number {
  if (t <= xs[0]) return ys[0];
  const last = xs.length - 1;
  if (t >= xs[last]) return ys[last];
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= t) lo = mid;
    else hi = mid;
  }
  const span = xs[hi] - xs[lo];
  if (span <= 0) return ys[lo];
  const frac = (t - xs[lo]) / span;
  return ys[lo] + frac * (ys[hi] - ys[lo]);
}

function verifyOne(filePath: string): { ok: boolean; summary: string } {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const slug = path.basename(filePath, '.circuit.json');
  const val = validateCircuit(raw);
  if (!val.ok) {
    const errs = val.issues.filter((i) => i.severity === 'error').map((i) => `  - [${i.code}] ${i.message}`);
    return { ok: false, summary: `FAIL ${slug} (validation)\n${errs.join('\n')}` };
  }

  const spec = raw as CircuitSpec;
  const trace = simulateCircuit(spec);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'circuit-lab-'));
  const cirPath = path.join(tmpDir, `${slug}.cir`);
  const datPath = path.join(tmpDir, `${slug}.dat`);

  try {
    const { netlistText, probeOrder } = toSpiceNetlist(spec, datPath);
    fs.writeFileSync(cirPath, netlistText, 'utf8');

    execFileSync('ngspice', ['-b', cirPath], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15000,
    });

    if (probeOrder.length === 0) {
      return {
        ok: true,
        summary: `PASS ${slug} (no comparable probes, solved in ${trace.solveMs.toFixed(1)} ms)`,
      };
    }

    const spice = parseWrdata(datPath);
    const spiceEnd = spice.times[spice.times.length - 1] ?? 0;
    if (spiceEnd < spec.simulation.duration * 0.99) {
      return {
        ok: false,
        summary: `FAIL ${slug} (ngspice stopped early at t=${spiceEnd.toExponential(3)} < ${spec.simulation.duration.toExponential(3)})`,
      };
    }
    const hasNonlinear = spec.components.some((c) =>
      ['diode', 'led', 'zener', 'bjt', 'mosfet', 'opamp', 'buffer', 'switch'].includes(c.type)
    );
    const tol = spec.verifyTolerance ?? (hasNonlinear ? 0.035 : 0.015);

    let allOk = true;
    const probeReports: string[] = [];

    for (let pi = 0; pi < probeOrder.length; pi++) {
      const pInfo = probeOrder[pi];
      const probe = spec.probes.find((p) => p.id === pInfo.id)!;
      const tsVals = sampleProbeFromTrace(spec, probe, trace);
      const spCol = spice.cols[pi];
      if (!spCol || spCol.length === 0) {
        allOk = false;
        probeReports.push(`    ${probe.label}: MISSING from ngspice output`);
        continue;
      }

      let minY = Infinity;
      let maxY = -Infinity;
      let sqErr = 0;
      let count = 0;
      for (let k = 0; k < trace.times.length; k++) {
        const spVal = interpAt(spice.times, spCol, trace.times[k]);
        if (spVal < minY) minY = spVal;
        if (spVal > maxY) maxY = spVal;
        const diff = tsVals[k] - spVal;
        sqErr += diff * diff;
        count++;
      }
      const rmse = Math.sqrt(sqErr / Math.max(1, count));
      const p2p = maxY - minY;
      const denom = Math.max(p2p, probe.kind === 'branchCurrent' ? 1e-3 : 0.1);
      const nrmse = rmse / denom;
      const pass = nrmse <= tol;
      if (!pass) allOk = false;
      probeReports.push(
        `    ${pass ? '✓' : '✗'} ${probe.label}: nRMSE=${(nrmse * 100).toFixed(2)}% (limit ${(tol * 100).toFixed(1)}%, rmse=${rmse.toExponential(2)}, p2p=${p2p.toExponential(2)})`
      );
    }

    const head = `${allOk ? 'PASS' : 'FAIL'} ${slug} (${trace.solveMs.toFixed(1)} ms, ${trace.internalSteps} steps, ${trace.substeps} substeps)`;
    return {
      ok: allOk,
      summary: [head, ...probeReports].join('\n'),
    };
  } catch (err) {
    return {
      ok: false,
      summary: `FAIL ${slug} (ngspice error): ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main() {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const circuitsDir = path.resolve(process.cwd(), 'circuits');
  if (!fs.existsSync(circuitsDir)) {
    console.error(`No circuits directory found at ${circuitsDir}`);
    process.exit(1);
  }

  let files = fs
    .readdirSync(circuitsDir)
    .filter((f) => f.endsWith('.circuit.json'))
    .sort()
    .map((f) => path.join(circuitsDir, f));

  if (args.length > 0) {
    const wanted = new Set(args.map((a) => a.replace(/\.circuit\.json$/, '')));
    files = files.filter((f) => wanted.has(path.basename(f, '.circuit.json')));
    if (files.length === 0) {
      console.error(`No matching circuit files for: ${args.join(', ')}`);
      process.exit(1);
    }
  }

  let failed = 0;
  for (const file of files) {
    const res = verifyOne(file);
    console.log(res.summary);
    if (!res.ok) failed++;
  }

  console.log(`\nVerified ${files.length} circuit(s): ${files.length - failed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
