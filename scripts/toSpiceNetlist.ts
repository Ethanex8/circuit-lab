import type { CircuitSpec, ComponentSpec, SourceParams } from '../src/schema/circuit';
import { extractNetlist, type ExtractedNetlist } from '../src/engine/netlist';
import { getDiodeParams } from '../src/engine/devices/semiconductors';

function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Number(n.toPrecision(10)).toString();
}

function spiceSourceValue(p: SourceParams): string {
  switch (p.waveform) {
    case 'dc':
      return `DC ${fmt(p.dc ?? 0)}`;
    case 'sine': {
      const dc = p.dc ?? 0;
      const amp = p.amplitude ?? 1;
      const freq = p.frequency ?? 1000;
      const phase = p.phase ?? 0;
      return `SIN(${fmt(dc)} ${fmt(amp)} ${fmt(freq)} 0 0 ${fmt(phase)})`;
    }
    case 'step': {
      const vLow = p.vLow ?? 0;
      const vHigh = p.vHigh ?? 5;
      const td = p.delay ?? 0;
      const tr = p.riseTime ?? 1e-6;
      return `PWL(0 ${fmt(vLow)} ${fmt(td)} ${fmt(vLow)} ${fmt(td + tr)} ${fmt(vHigh)})`;
    }
    case 'pulse':
    case 'pwm': {
      const vLow = p.vLow ?? 0;
      const vHigh = p.vHigh ?? 5;
      const td = p.delay ?? 0;
      const per = p.period ?? (p.frequency ? 1 / p.frequency : 1e-3);
      const tr = p.riseTime ?? Math.min(1e-6, per * 0.005);
      const tf = p.fallTime ?? tr;
      const pw =
        p.waveform === 'pwm'
          ? Math.max(0, per * (p.dutyCycle ?? 0.5) - 0.5 * (tr + tf))
          : p.pulseWidth ?? per * 0.5;
      return `PULSE(${fmt(vLow)} ${fmt(vHigh)} ${fmt(td)} ${fmt(tr)} ${fmt(tf)} ${fmt(pw)} ${fmt(per)})`;
    }
    case 'am': {
      const amp = p.amplitude ?? 1;
      const fc = p.frequency ?? 25000;
      const fm = p.modFrequency ?? 1000;
      const m = p.modIndex ?? 0.6;
      const td = p.delay ?? 0;
      if (m <= 1e-6) {
        return `SIN(${fmt(p.dc ?? 0)} ${fmt(amp)} ${fmt(fc)} ${fmt(td)})`;
      }
      return `AM(${fmt(amp * m)} ${fmt(1 / m)} ${fmt(fm)} ${fmt(fc)} ${fmt(td)})`;
    }
  }
}

function spiceNodeName(netId: number): string {
  return netId === 0 ? '0' : `n${netId}`;
}

/**
 * Convert a CircuitSpec into a matching ngspice batch netlist.
 * Returns both the netlist text and a mapping of probe IDs to SPICE print expressions.
 */
export function toSpiceNetlist(
  spec: CircuitSpec,
  wrdataPath: string
): {
  netlistText: string;
  extracted: ExtractedNetlist;
  probeOrder: Array<{ id: string; expr: string }>;
} {
  const extracted = extractNetlist(spec);
  const lines: string[] = [];
  const modelLines = new Set<string>();
  const senseMap = new Map<string, string>(); // compId -> V_sense name for current probing

  lines.push(`* Circuit Lab auto-generated netlist: ${spec.id}`);
  lines.push('.options temp=26.85 tnom=26.85 gmin=1e-12 rshunt=1e11 method=gear reltol=1e-4 abstol=1e-7 vntol=1e-5');

  let auxId = 1000;
  const switchAuxNodes = () => auxId++;

  for (const comp of extracted.activeComponents) {
    const nets = extracted.componentNets.get(comp.id)!.map(spiceNodeName);
    const sid = comp.id.replace(/[^a-zA-Z0-9_]/g, '_');

    switch (comp.type) {
      case 'resistor':
        lines.push(`R_${sid} ${nets[0]} ${nets[1]} ${fmt(comp.params.resistance)}`);
        break;

      case 'capacitor': {
        const ic =
          spec.simulation.initialCondition === 'zero' && comp.params.initialVoltage !== undefined
            ? ` IC=${fmt(comp.params.initialVoltage)}`
            : '';
        lines.push(`C_${sid} ${nets[0]} ${nets[1]} ${fmt(comp.params.capacitance)}${ic}`);
        break;
      }

      case 'inductor': {
        const rSer = comp.params.rSeries ?? 0;
        if (rSer > 0) {
          const mid = `n_aux_${switchAuxNodes()}`;
          lines.push(`R_ser_${sid} ${nets[0]} ${mid} ${fmt(rSer)}`);
          const ic =
            spec.simulation.initialCondition === 'zero' && comp.params.initialCurrent !== undefined
              ? ` IC=${fmt(comp.params.initialCurrent)}`
              : '';
          lines.push(`L_${sid} ${mid} ${nets[1]} ${fmt(comp.params.inductance)}${ic}`);
        } else {
          const ic =
            spec.simulation.initialCondition === 'zero' && comp.params.initialCurrent !== undefined
              ? ` IC=${fmt(comp.params.initialCurrent)}`
              : '';
          lines.push(`L_${sid} ${nets[0]} ${nets[1]} ${fmt(comp.params.inductance)}${ic}`);
        }
        senseMap.set(comp.id, `i(L_${sid})`);
        break;
      }

      case 'voltage_source':
        lines.push(`V_${sid} ${nets[0]} ${nets[1]} ${spiceSourceValue(comp.params)}`);
        senseMap.set(comp.id, `i(V_${sid})`);
        break;

      case 'current_source':
        lines.push(`I_${sid} ${nets[0]} ${nets[1]} ${spiceSourceValue(comp.params)}`);
        break;

      case 'switch': {
        const rOn = comp.params.rOn ?? 0.01;
        const rOff = comp.params.rOff ?? 1e8;
        const mName = `SW_${sid}`;
        modelLines.add(`.model ${mName} SW(Ron=${fmt(rOn)} Roff=${fmt(rOff)} Vt=0.5 Vh=0.0)`);
        const ctrlNode = `n_sw_${sid}`;
        const events = [...(comp.params.events ?? [])].sort((a, b) => a.t - b.t);
        const v0 = comp.params.initialClosed ? 1 : 0;
        const pwlPts: string[] = [`0 ${v0}`];
        let prevV = v0;
        for (const ev of events) {
          const nextV = ev.closed ? 1 : 0;
          if (ev.t > 0) {
            pwlPts.push(`${fmt(ev.t)} ${prevV}`);
            pwlPts.push(`${fmt(ev.t + 1e-9)} ${nextV}`);
          } else {
            pwlPts[0] = `0 ${nextV}`;
          }
          prevV = nextV;
        }
        lines.push(`V_sw_${sid} ${ctrlNode} 0 PWL(${pwlPts.join(' ')})`);
        lines.push(`S_${sid} ${nets[0]} ${nets[1]} ${ctrlNode} 0 ${mName}`);
        break;
      }

      case 'diode':
      case 'led':
      case 'zener': {
        const dp = getDiodeParams(comp);
        const mName = `DMOD_${sid}`;
        const bvPart = dp.bv !== undefined ? ` BV=${fmt(dp.bv)} IBV=1e-3 NBV=1.0` : '';
        modelLines.add(
          `.model ${mName} D(IS=${fmt(dp.is)} N=${fmt(dp.n)} RS=${fmt(dp.rs)}${bvPart})`
        );
        lines.push(`D_${sid} ${nets[0]} ${nets[1]} ${mName}`);
        break;
      }

      case 'opamp': {
        const gain = comp.params.gain ?? 1e4;
        const vcc = comp.params.vcc ?? 15;
        const vee = comp.params.vee ?? -15;
        const rIn = comp.params.rIn ?? 1e7;
        const rOut = comp.params.rOut ?? 50;
        const vMid = 0.5 * (vcc + vee);
        const vHalf = Math.max(0.1, 0.5 * (vcc - vee));
        const intNode = `n_oa_${sid}`;
        // pins: [in_n, in_p, out]
        lines.push(`Rin_${sid} ${nets[1]} ${nets[0]} ${fmt(rIn)}`);
        lines.push(
          `B_${sid} ${intNode} 0 V=${fmt(vMid)} + ${fmt(vHalf)}*tanh(${fmt(gain / vHalf)}*(v(${nets[1]})-v(${nets[0]})))`
        );
        lines.push(`Rout_${sid} ${intNode} ${nets[2]} ${fmt(rOut)}`);
        break;
      }

      case 'buffer': {
        const vHigh = comp.params.vHigh ?? 5;
        const vLow = comp.params.vLow ?? 0;
        const vTh = comp.params.vThreshold ?? 0.5 * (vHigh + vLow);
        const gain = comp.params.gain ?? 40;
        const rIn = comp.params.rIn ?? 1e8;
        const rOut = comp.params.rOut ?? 50;
        const vMid = 0.5 * (vHigh + vLow);
        const vHalf = Math.max(0.1, 0.5 * (vHigh - vLow));
        const intNode = `n_buf_${sid}`;
        const vInExpr = nets[0] === '0' ? '0' : `v(${nets[0]})`;
        // pins: [in, out]
        lines.push(`Rin_${sid} ${nets[0]} 0 ${fmt(rIn)}`);
        if (comp.params.clampDiode) {
          const mClamp = `DCLAMP_${sid}`;
          modelLines.add(`.model ${mClamp} D(IS=1e-14 N=1 RS=10)`);
          lines.push(`D_clamp_${sid} 0 ${nets[0]} ${mClamp}`);
        }
        lines.push(
          `B_${sid} ${intNode} 0 V=${fmt(vMid)} + ${fmt(vHalf)}*tanh(${fmt(gain / vHalf)}*(${vInExpr}-${fmt(vTh)}))`
        );
        lines.push(`Rout_${sid} ${intNode} ${nets[1]} ${fmt(rOut)}`);
        break;
      }

      case 'bjt': {
        const mName = `QMOD_${sid}`;
        const kind = comp.params.polarity === 'npn' ? 'NPN' : 'PNP';
        const is = comp.params.is ?? 1e-14;
        const bf = comp.params.bf ?? 100;
        const br = comp.params.br ?? 1;
        const vafPart = comp.params.vaf ? ` VAF=${fmt(comp.params.vaf)}` : '';
        modelLines.add(`.model ${mName} ${kind}(IS=${fmt(is)} BF=${fmt(bf)} BR=${fmt(br)}${vafPart})`);
        // pins: [base, collector, emitter] -> SPICE Q expects C B E
        lines.push(`Q_${sid} ${nets[1]} ${nets[0]} ${nets[2]} ${mName}`);
        break;
      }

      case 'mosfet': {
        const mName = `MMOD_${sid}`;
        const kind = comp.params.polarity === 'nmos' ? 'NMOS' : 'PMOS';
        const vth =
          comp.params.polarity === 'nmos'
            ? Math.abs(comp.params.vth ?? 2.0)
            : -Math.abs(comp.params.vth ?? 2.0);
        const kp = comp.params.kp ?? 0.5;
        const lambda = comp.params.lambda ?? 0.01;
        modelLines.add(
          `.model ${mName} ${kind}(LEVEL=1 VTO=${fmt(vth)} KP=${fmt(kp)} LAMBDA=${fmt(lambda)})`
        );
        // pins: [gate, drain, source] -> SPICE M expects D G S B
        lines.push(`M_${sid} ${nets[1]} ${nets[0]} ${nets[2]} ${nets[2]} ${mName} W=1 L=1`);
        break;
      }

      case 'ground':
        break;
    }
  }

  for (const ml of modelLines) lines.push(ml);

  // Build probe expression list
  const probeOrder: Array<{ id: string; expr: string }> = [];
  const resolveExprNet = (name: string): string => {
    if (name === 'GND' || name === '0') return '0';
    const byLabel = extracted.labelToNet.get(name);
    if (byLabel !== undefined) return spiceNodeName(byLabel);
    const m = /^N(\d+)$/.exec(name);
    if (m) return spiceNodeName(Number(m[1]));
    return '0';
  };

  for (const probe of spec.probes) {
    if (probe.kind === 'nodeVoltage') {
      const n = resolveExprNet(probe.target);
      probeOrder.push({ id: probe.id, expr: n === '0' ? '0' : `v(${n})` });
    } else if (probe.kind === 'diffVoltage' && probe.targetNeg) {
      const np = resolveExprNet(probe.target);
      const nn = resolveExprNet(probe.targetNeg);
      probeOrder.push({ id: probe.id, expr: `v(${np},${nn})` });
    } else if (probe.kind === 'branchCurrent') {
      const existing = senseMap.get(probe.target);
      const comp: ComponentSpec | undefined = extracted.activeComponents.find(
        (c) => c.id === probe.target
      );
      if (existing) {
        probeOrder.push({ id: probe.id, expr: existing });
      } else if (comp && comp.type === 'resistor') {
        const nets = extracted.componentNets.get(comp.id)!.map(spiceNodeName);
        const vp = nets[0] === '0' ? '0' : `v(${nets[0]})`;
        const vn = nets[1] === '0' ? '0' : `v(${nets[1]})`;
        const diff =
          vp === '0' ? `(-${vn})` : vn === '0' ? vp : `(${vp}-${vn})`;
        probeOrder.push({
          id: probe.id,
          expr: `${diff}/${fmt(comp.params.resistance)}`,
        });
      }
    }
  }

  // Use a fine step so ngspice accurately resolves switching edges
  const stepMax = Math.min(spec.simulation.dt, spec.simulation.duration / 400);
  const uicFlag = spec.simulation.initialCondition === 'zero' ? ' uic' : '';
  lines.push(`.tran ${fmt(stepMax)} ${fmt(spec.simulation.duration)} 0 ${fmt(stepMax)}${uicFlag}`);
  lines.push('.control');
  lines.push('set wr_vecnames');
  lines.push('set wr_singlescale');
  lines.push('run');
  if (probeOrder.length > 0) {
    const exprs = probeOrder.map((p) => p.expr).join(' ');
    lines.push(`wrdata ${wrdataPath} ${exprs}`);
  }
  lines.push('quit');
  lines.push('.endc');
  lines.push('.end');

  return {
    netlistText: lines.join('\n') + '\n',
    extracted,
    probeOrder,
  };
}
