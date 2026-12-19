import { CircuitSpecSchema, type CircuitSpec } from '../schema/circuit';
import { coordKey } from './pinGeometry';
import { extractNetlist, type ExtractedNetlist } from './netlist';

export interface LintIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  componentId?: string;
}

export interface ValidationResult {
  ok: boolean;
  issues: LintIssue[];
  netlist?: ExtractedNetlist;
}

/**
 * Validate schema, schematic geometry, and electrical topology invariants.
 */
export function validateCircuit(raw: unknown): ValidationResult {
  const issues: LintIssue[] = [];
  const parsed = CircuitSpecSchema.safeParse(raw);
  if (!parsed.success) {
    for (const err of parsed.error.issues) {
      issues.push({
        severity: 'error',
        code: 'SCHEMA',
        message: `${err.path.join('.') || 'root'}: ${err.message}`,
      });
    }
    return { ok: false, issues };
  }

  const spec: CircuitSpec = parsed.data;
  const compIds = new Set<string>();
  const bodyCoords = new Map<string, string>();

  // Duplicate IDs & overlapping component bodies
  for (const comp of spec.components) {
    if (compIds.has(comp.id)) {
      issues.push({
        severity: 'error',
        code: 'DUPLICATE_ID',
        message: `Duplicate component ID "${comp.id}"`,
        componentId: comp.id,
      });
    }
    compIds.add(comp.id);

    if (comp.type !== 'ground') {
      const k = coordKey(comp.grid.x, comp.grid.y);
      const prev = bodyCoords.get(k);
      if (prev) {
        issues.push({
          severity: 'error',
          code: 'OVERLAP',
          message: `Components "${prev}" and "${comp.id}" overlap at grid (${comp.grid.x}, ${comp.grid.y})`,
          componentId: comp.id,
        });
      }
      bodyCoords.set(k, comp.id);
    }
  }

  const netlist = extractNetlist(spec);

  // Ground reference required
  if (netlist.groundCoords.length === 0) {
    issues.push({
      severity: 'error',
      code: 'NO_GROUND',
      message: 'Circuit must contain at least one ground symbol or GND net label.',
    });
  }

  // Degree per coordinate (to detect floating pins)
  const netPinCount = new Map<number, number>();
  for (const comp of netlist.activeComponents) {
    const nets = netlist.componentNets.get(comp.id)!;
    const pins = netlist.componentPins.get(comp.id)!;
    for (let i = 0; i < nets.length; i++) {
      const nid = nets[i];
      netPinCount.set(nid, (netPinCount.get(nid) ?? 0) + 1);
      // Ground pins are grounded by definition; ignore here
      void pins[i];
    }
  }

  for (const comp of netlist.activeComponents) {
    const nets = netlist.componentNets.get(comp.id)!;
    const pins = netlist.componentPins.get(comp.id)!;
    for (let i = 0; i < nets.length; i++) {
      const nid = nets[i];
      if (nid !== 0 && (netPinCount.get(nid) ?? 0) < 2) {
        issues.push({
          severity: 'error',
          code: 'FLOATING_PIN',
          message: `Component "${comp.id}" pin "${pins[i].pinName}" at (${pins[i].x}, ${pins[i].y}) is floating (net ${netlist.netNames[nid]} has only 1 pin).`,
          componentId: comp.id,
        });
      }
    }
  }

  // Detect zero-resistance voltage-source loops (including self-shorted sources)
  const vEdgeAdj = new Map<number, Array<{ to: number; id: string }>>();
  const addVEdge = (a: number, b: number, id: string) => {
    if (!vEdgeAdj.has(a)) vEdgeAdj.set(a, []);
    if (!vEdgeAdj.has(b)) vEdgeAdj.set(b, []);
    vEdgeAdj.get(a)!.push({ to: b, id });
    vEdgeAdj.get(b)!.push({ to: a, id });
  };
  for (const comp of netlist.activeComponents) {
    if (comp.type === 'voltage_source') {
      const [np, nn] = netlist.componentNets.get(comp.id)!;
      if (np === nn) {
        issues.push({
          severity: 'error',
          code: 'SHORTED_SOURCE',
          message: `Voltage source "${comp.id}" has both terminals connected to net ${netlist.netNames[np]}.`,
          componentId: comp.id,
        });
      } else {
        addVEdge(np, nn, comp.id);
      }
    }
  }

  // Cycle check in voltage-source subgraph
  const visited = new Set<number>();
  const hasCycle = (node: number, parentEdge: string | null): boolean => {
    visited.add(node);
    for (const edge of vEdgeAdj.get(node) ?? []) {
      if (edge.id === parentEdge) continue;
      if (visited.has(edge.to)) return true;
      if (hasCycle(edge.to, edge.id)) return true;
    }
    return false;
  };
  for (const start of vEdgeAdj.keys()) {
    if (!visited.has(start) && hasCycle(start, null)) {
      issues.push({
        severity: 'error',
        code: 'V_LOOP',
        message: 'Zero-resistance voltage source loop detected.',
      });
      break;
    }
  }

  // Validate controls reference existing components
  for (const ctrl of spec.controls) {
    if (!compIds.has(ctrl.componentId)) {
      issues.push({
        severity: 'error',
        code: 'BAD_CONTROL',
        message: `Control "${ctrl.id}" references unknown component "${ctrl.componentId}".`,
      });
    }
  }

  // Validate events lie within simulation duration
  for (const ev of spec.events) {
    if (ev.t > spec.simulation.duration * 1.0001) {
      issues.push({
        severity: 'error',
        code: 'BAD_EVENT',
        message: `Timeline event "${ev.label}" at t=${ev.t} exceeds duration ${spec.simulation.duration}.`,
      });
    }
    if (ev.focusComponentId && !compIds.has(ev.focusComponentId)) {
      issues.push({
        severity: 'warning',
        code: 'BAD_EVENT_FOCUS',
        message: `Event "${ev.label}" references unknown focus component "${ev.focusComponentId}".`,
      });
    }
  }

  // Validate probes
  for (const probe of spec.probes) {
    if (probe.kind === 'nodeVoltage' || probe.kind === 'diffVoltage') {
      const targetOk =
        probe.target === 'GND' ||
        probe.target === '0' ||
        netlist.labelToNet.has(probe.target) ||
        /^N\d+$/.test(probe.target);
      if (!targetOk) {
        issues.push({
          severity: 'error',
          code: 'BAD_PROBE',
          message: `Probe "${probe.id}" targets unknown net "${probe.target}".`,
        });
      }
      if (probe.kind === 'diffVoltage') {
        if (!probe.targetNeg) {
          issues.push({
            severity: 'error',
            code: 'BAD_PROBE',
            message: `Differential probe "${probe.id}" requires targetNeg.`,
          });
        } else {
          const negOk =
            probe.targetNeg === 'GND' ||
            probe.targetNeg === '0' ||
            netlist.labelToNet.has(probe.targetNeg) ||
            /^N\d+$/.test(probe.targetNeg);
          if (!negOk) {
            issues.push({
              severity: 'error',
              code: 'BAD_PROBE',
              message: `Differential probe "${probe.id}" targets unknown targetNeg "${probe.targetNeg}".`,
            });
          }
        }
      }
    } else if (!compIds.has(probe.target)) {
      issues.push({
        severity: 'error',
        code: 'BAD_PROBE',
        message: `Probe "${probe.id}" targets unknown component "${probe.target}".`,
      });
    }
  }

  // Ensure simulation step is sane
  if (spec.simulation.dt > spec.simulation.duration / 10) {
    issues.push({
      severity: 'warning',
      code: 'COARSE_DT',
      message: `dt (${spec.simulation.dt}) is larger than duration/10; consider finer time step.`,
    });
  }

  return {
    ok: !issues.some((i) => i.severity === 'error'),
    issues,
    netlist,
  };
}
