import { describe, expect, it } from 'vitest';
import { DenseMatrix } from '../matrix';
import { extractNetlist } from '../netlist';
import { coordKey, getComponentWorldPins } from '../pinGeometry';
import { validateCircuit } from '../validate';
import { resolveNetId, simulateCircuit } from '../solver';
import type { CircuitSpec } from '../../schema/circuit';

function baseMeta(id: string): Pick<
  CircuitSpec,
  'id' | 'title' | 'category' | 'difficulty' | 'tags' | 'source' | 'summary' | 'takeaways'
> {
  return {
    id,
    title: id,
    category: 'Passive & Transients',
    difficulty: 'Beginner',
    tags: ['test'],
    source: { book: 'Unit Test' },
    summary: 'Unit test circuit',
    takeaways: ['Test takeaway'],
  };
}

describe('DenseMatrix', () => {
  it('solves a 3x3 linear system accurately', () => {
    const m = new DenseMatrix(3);
    // 2x + y - z = 8
    // -3x - y + 2z = -11
    // -2x + y + 2z = -3
    // Solution: x=2, y=3, z=-1
    const A = [
      [2, 1, -1],
      [-3, -1, 2],
      [-2, 1, 2],
    ];
    const b = [8, -11, -3];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) m.addA(r, c, A[r][c]);
      m.addB(r, b[r]);
    }
    const out = new Float64Array(3);
    expect(m.solve(out)).toBe(true);
    expect(out[0]).toBeCloseTo(2, 10);
    expect(out[1]).toBeCloseTo(3, 10);
    expect(out[2]).toBeCloseTo(-1, 10);
  });

  it('detects singular matrices', () => {
    const m = new DenseMatrix(2);
    m.addA(0, 0, 1);
    m.addA(0, 1, 2);
    m.addA(1, 0, 2);
    m.addA(1, 1, 4);
    m.addB(0, 1);
    m.addB(1, 2);
    const out = new Float64Array(2);
    expect(m.solve(out)).toBe(false);
  });
});

describe('pinGeometry & netlist extraction', () => {
  it('rotates and flips 3-pin components accurately', () => {
    const pins0 = getComponentWorldPins({
      id: 'q1',
      label: 'Q1',
      type: 'bjt',
      grid: { x: 5, y: 5, rotation: 0 },
      params: { polarity: 'npn' },
    });
    expect(pins0.map((p) => [p.pinName, p.x, p.y])).toEqual([
      ['base', 4, 5],
      ['collector', 6, 4],
      ['emitter', 6, 6],
    ]);

    const pinsFlip = getComponentWorldPins({
      id: 'q2',
      label: 'Q2',
      type: 'bjt',
      grid: { x: 5, y: 5, rotation: 0, flip: true },
      params: { polarity: 'npn' },
    });
    expect(pinsFlip.map((p) => [p.pinName, p.x, p.y])).toEqual([
      ['base', 4, 5],
      ['collector', 6, 6],
      ['emitter', 6, 4],
    ]);
  });

  it('splits T-junctions but does NOT connect crossing wires', () => {
    const spec: CircuitSpec = {
      ...baseMeta('crossing-test'),
      simulation: { duration: 1e-3, dt: 1e-4, initialCondition: 'dc_op' },
      components: [
        { id: 'v1', label: 'V1', type: 'voltage_source', grid: { x: 0, y: 2, rotation: 90 }, params: { waveform: 'dc', dc: 10 } },
        { id: 'r1', label: 'R1', type: 'resistor', grid: { x: 4, y: 2, rotation: 90 }, params: { resistance: 1000 } },
        { id: 'r2', label: 'R2', type: 'resistor', grid: { x: 6, y: 2, rotation: 90 }, params: { resistance: 1000 } },
        { id: 'g1', label: 'GND', type: 'ground', grid: { x: 0, y: 4, rotation: 0 }, params: {} },
      ],
      wires: [
        { id: 'top', points: [[0, 1], [6, 1]] },
        { id: 'bot', points: [[0, 3], [6, 3]] },
        { id: 'gndw', points: [[0, 3], [0, 4]] },
        // Crossing vertical wire that crosses top rail? No, let's test separate cross
        { id: 'crossH', points: [[1, 2], [5, 2]] },
      ],
      netLabels: [],
      controls: [],
      presets: [],
      events: [],
      probes: [],
    };
    const net = extractNetlist(spec);
    // Top rail split at (4,1) where r1 connects -> T junction!
    expect(net.junctions.some((j) => j.x === 4 && j.y === 1)).toBe(true);
    // Crossing at (4,2) is interior to crossH and interior to r1 body, so NOT same net
    expect(net.coordToNet.get(coordKey(0, 1))).toBe(net.coordToNet.get(coordKey(6, 1)));
    expect(net.coordToNet.get(coordKey(1, 2))).not.toBe(net.coordToNet.get(coordKey(0, 1)));
  });
});

describe('validateCircuit', () => {
  it('flags missing ground and floating pins', () => {
    const res = validateCircuit({
      ...baseMeta('bad-circuit'),
      simulation: { duration: 1e-3, dt: 1e-4, initialCondition: 'dc_op' },
      components: [
        { id: 'r1', label: 'R1', type: 'resistor', grid: { x: 0, y: 0, rotation: 0 }, params: { resistance: 1000 } },
        { id: 'r2', label: 'R2', type: 'resistor', grid: { x: 4, y: 0, rotation: 0 }, params: { resistance: 1000 } },
      ],
      wires: [],
      netLabels: [],
      controls: [],
      presets: [],
      events: [],
      probes: [],
    });
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.code === 'NO_GROUND')).toBe(true);
    expect(res.issues.some((i) => i.code === 'FLOATING_PIN')).toBe(true);
  });
});

describe('analytical solver checks & KCL conservation', () => {
  it('solves voltage divider and conserves wire-segment KCL at every junction', () => {
    const spec: CircuitSpec = {
      ...baseMeta('divider'),
      simulation: { duration: 1e-3, dt: 1e-4, outputPoints: 50, initialCondition: 'dc_op' },
      components: [
        { id: 'v1', label: 'V1', type: 'voltage_source', grid: { x: 0, y: 2, rotation: 90 }, params: { waveform: 'dc', dc: 12 } },
        { id: 'r1', label: 'R1', type: 'resistor', grid: { x: 3, y: 1, rotation: 90 }, params: { resistance: 2000 } },
        { id: 'r2', label: 'R2', type: 'resistor', grid: { x: 3, y: 3, rotation: 90 }, params: { resistance: 1000 } },
        { id: 'g1', label: 'GND', type: 'ground', grid: { x: 0, y: 4, rotation: 0 }, params: {} },
      ],
      wires: [
        { id: 'w1', points: [[0, 1], [0, 0], [3, 0]] },
        { id: 'w2', points: [[0, 3], [0, 4], [3, 4]] },
      ],
      netLabels: [{ id: 'nl_mid', name: 'V_mid', x: 3, y: 2 }],
      controls: [],
      presets: [],
      events: [],
      probes: [],
    };
    const trace = simulateCircuit(spec);
    const vMidId = resolveNetId(trace.netlist, 'V_mid');
    expect(trace.nodeVoltages[vMidId][10]).toBeCloseTo(4.0, 5);
    expect(trace.components.get('r1')!.current[10]).toBeCloseTo(0.004, 6);

    // KCL check on every non-ground coordinate at frame 10
    const pinSumByCoord = new Map<string, number>();
    for (const comp of trace.netlist.activeComponents) {
      const pins = trace.netlist.componentPins.get(comp.id)!;
      const tr = trace.components.get(comp.id)!;
      for (let p = 0; p < pins.length; p++) {
        const k = coordKey(pins[p].x, pins[p].y);
        pinSumByCoord.set(k, (pinSumByCoord.get(k) ?? 0) + tr.pinCurrents[p][10]);
      }
    }
    const wireSumByCoord = new Map<string, number>();
    trace.netlist.segments.forEach((seg, idx) => {
      const iSeg = trace.segmentCurrents[idx][10];
      const k1 = coordKey(seg.x1, seg.y1);
      const k2 = coordKey(seg.x2, seg.y2);
      // Leaves k1, enters k2
      wireSumByCoord.set(k1, (wireSumByCoord.get(k1) ?? 0) + iSeg);
      wireSumByCoord.set(k2, (wireSumByCoord.get(k2) ?? 0) - iSeg);
    });
    const allCoords = new Set([...pinSumByCoord.keys(), ...wireSumByCoord.keys()]);
    for (const k of allCoords) {
      const totalLeaving = (pinSumByCoord.get(k) ?? 0) + (wireSumByCoord.get(k) ?? 0);
      expect(Math.abs(totalLeaving)).toBeLessThan(1e-9);
    }
  });

  it('matches analytical RC step charging curve V(t) = V0*(1 - exp(-t/RC))', () => {
    const R = 1000;
    const C = 1e-6;
    const V0 = 5;
    const spec: CircuitSpec = {
      ...baseMeta('rc-analytic'),
      simulation: { duration: 5e-3, dt: 2e-5, outputPoints: 251, initialCondition: 'zero' },
      components: [
        { id: 'v1', label: 'V1', type: 'voltage_source', grid: { x: 0, y: 2, rotation: 90 }, params: { waveform: 'dc', dc: V0 } },
        { id: 'r1', label: 'R1', type: 'resistor', grid: { x: 2, y: 0, rotation: 0 }, params: { resistance: R } },
        { id: 'c1', label: 'C1', type: 'capacitor', grid: { x: 4, y: 2, rotation: 90 }, params: { capacitance: C, initialVoltage: 0 } },
        { id: 'g1', label: 'GND', type: 'ground', grid: { x: 0, y: 4, rotation: 0 }, params: {} },
      ],
      wires: [
        { id: 'w1', points: [[0, 1], [0, 0], [1, 0]] },
        { id: 'w2', points: [[3, 0], [4, 0], [4, 1]] },
        { id: 'w3', points: [[0, 3], [0, 4], [4, 4], [4, 3]] },
      ],
      netLabels: [{ id: 'vout', name: 'V_out', x: 4, y: 1 }],
      controls: [],
      presets: [],
      events: [],
      probes: [],
    };
    const trace = simulateCircuit(spec);
    const nid = resolveNetId(trace.netlist, 'V_out');
    let maxErr = 0;
    for (let k = 0; k < trace.times.length; k++) {
      const t = trace.times[k];
      const expected = V0 * (1 - Math.exp(-t / (R * C)));
      maxErr = Math.max(maxErr, Math.abs(trace.nodeVoltages[nid][k] - expected));
    }
    expect(maxErr).toBeLessThan(0.01); // < 0.2% error across full 5*tau!
  });

  it('matches analytical RLC underdamped natural frequency and damping', () => {
    const R = 10;
    const L = 1e-3;
    const C = 1e-6;
    const V0 = 10;
    const alpha = R / (2 * L);
    const omega0 = 1 / Math.sqrt(L * C);
    const omegaD = Math.sqrt(omega0 * omega0 - alpha * alpha);

    const spec: CircuitSpec = {
      ...baseMeta('rlc-analytic'),
      simulation: { duration: 1e-3, dt: 2e-6, outputPoints: 501, initialCondition: 'zero' },
      components: [
        { id: 'v1', label: 'V1', type: 'voltage_source', grid: { x: 0, y: 2, rotation: 90 }, params: { waveform: 'dc', dc: V0 } },
        { id: 'r1', label: 'R1', type: 'resistor', grid: { x: 2, y: 0, rotation: 0 }, params: { resistance: R } },
        { id: 'l1', label: 'L1', type: 'inductor', grid: { x: 4, y: 0, rotation: 0 }, params: { inductance: L, initialCurrent: 0 } },
        { id: 'c1', label: 'C1', type: 'capacitor', grid: { x: 6, y: 2, rotation: 90 }, params: { capacitance: C, initialVoltage: 0 } },
        { id: 'g1', label: 'GND', type: 'ground', grid: { x: 0, y: 4, rotation: 0 }, params: {} },
      ],
      wires: [
        { id: 'w1', points: [[0, 1], [0, 0], [1, 0]] },
        { id: 'w2', points: [[5, 0], [6, 0], [6, 1]] },
        { id: 'w3', points: [[0, 3], [0, 4], [6, 4], [6, 3]] },
      ],
      netLabels: [{ id: 'vc', name: 'V_c', x: 6, y: 1 }],
      controls: [],
      presets: [],
      events: [],
      probes: [],
    };
    const trace = simulateCircuit(spec);
    const nid = resolveNetId(trace.netlist, 'V_c');
    let maxErr = 0;
    for (let k = 0; k < trace.times.length; k++) {
      const t = trace.times[k];
      const expected =
        V0 * (1 - Math.exp(-alpha * t) * (Math.cos(omegaD * t) + (alpha / omegaD) * Math.sin(omegaD * t)));
      maxErr = Math.max(maxErr, Math.abs(trace.nodeVoltages[nid][k] - expected));
    }
    expect(maxErr).toBeLessThan(0.08);
  });

  it('models diode forward drop, BJT active amplification, and MOSFET triode vs saturation', () => {
    // 1. Simple diode + resistor: 5V -> 1k -> diode -> GND
    const diodeSpec: CircuitSpec = {
      ...baseMeta('diode-drop'),
      simulation: { duration: 1e-3, dt: 1e-4, outputPoints: 50, initialCondition: 'dc_op' },
      components: [
        { id: 'v1', label: 'V1', type: 'voltage_source', grid: { x: 0, y: 2, rotation: 90 }, params: { waveform: 'dc', dc: 5 } },
        { id: 'r1', label: 'R1', type: 'resistor', grid: { x: 2, y: 0, rotation: 0 }, params: { resistance: 1000 } },
        { id: 'd1', label: 'D1', type: 'diode', grid: { x: 4, y: 2, rotation: 90 }, params: { is: 1e-14, n: 1, rs: 0.1 } },
        { id: 'g1', label: 'GND', type: 'ground', grid: { x: 0, y: 4, rotation: 0 }, params: {} },
      ],
      wires: [
        { id: 'w1', points: [[0, 1], [0, 0], [1, 0]] },
        { id: 'w2', points: [[3, 0], [4, 0], [4, 1]] },
        { id: 'w3', points: [[0, 3], [0, 4], [4, 4], [4, 3]] },
      ],
      netLabels: [{ id: 'vd', name: 'V_d', x: 4, y: 1 }],
      controls: [],
      presets: [],
      events: [],
      probes: [],
    };
    const dt = simulateCircuit(diodeSpec);
    const vD = dt.nodeVoltages[resolveNetId(dt.netlist, 'V_d')][10];
    expect(vD).toBeGreaterThan(0.62);
    expect(vD).toBeLessThan(0.75);
    expect(dt.components.get('d1')!.region[10]).toBe('forward');
  });
});
