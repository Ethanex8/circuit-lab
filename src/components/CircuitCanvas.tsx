import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import type { CircuitSpec, ComponentSpec } from '../schema/circuit';
import type { SimulationTrace } from '../engine/types';
import { getComponentWorldPins } from '../engine/pinGeometry';
import { formatSI, regionBadge, voltageToColor } from '../utils/formatting';

const GRID = 56;

interface Props {
  spec: CircuitSpec;
  trace: SimulationTrace;
  frame: number;
  theme: 'dark' | 'light';
  flowMode: 'conventional' | 'electron';
  showVoltages: boolean;
  focusComponentId?: string | null;
  onProbeNode?: (netName: string) => void;
  onProbeComponent?: (compId: string, label: string) => void;
}

interface HoverInfo {
  title: string;
  subtitle?: string;
  rows: Array<{ k: string; v: string }>;
}

function getBounds(spec: CircuitSpec) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const expand = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const c of spec.components) {
    expand(c.grid.x, c.grid.y);
    for (const p of getComponentWorldPins(c)) expand(p.x, p.y);
  }
  for (const w of spec.wires) {
    for (const [x, y] of w.points) expand(x, y);
  }
  if (!Number.isFinite(minX)) return { x: -100, y: -100, w: 600, h: 400 };
  const padX = 1.75;
  const padTop = 2.35;
  const padBot = 2.05;
  return {
    x: (minX - padX) * GRID,
    y: (minY - padTop) * GRID,
    w: (maxX - minX + padX * 2) * GRID,
    h: (maxY - minY + padTop + padBot) * GRID,
  };
}

function paramSubtitle(comp: ComponentSpec): string {
  switch (comp.type) {
    case 'resistor':
      return formatSI(comp.params.resistance, 'Ω', 2);
    case 'capacitor':
      return formatSI(comp.params.capacitance, 'F', 2);
    case 'inductor':
      return formatSI(comp.params.inductance, 'H', 2);
    case 'voltage_source':
      if (comp.params.waveform === 'dc') return `${formatSI(comp.params.dc ?? 0, 'V', 2)} DC`;
      if (comp.params.waveform === 'sine')
        return `${formatSI(comp.params.amplitude ?? 1, 'V', 2)} @ ${formatSI(comp.params.frequency ?? 1000, 'Hz', 1)}`;
      if (comp.params.waveform === 'am')
        return `AM ${formatSI(comp.params.frequency ?? 25000, 'Hz', 1)}`;
      if (comp.params.waveform === 'pwm')
        return `PWM ${Math.round((comp.params.dutyCycle ?? 0.5) * 100)}%`;
      return comp.params.waveform.toUpperCase();
    case 'current_source':
      return formatSI(comp.params.dc ?? comp.params.amplitude ?? 0, 'A', 2);
    case 'bjt':
      return comp.params.polarity.toUpperCase();
    case 'mosfet':
      return comp.params.polarity.toUpperCase();
    case 'zener':
      return `${(comp.params.bv ?? 5.1).toFixed(1)} V`;
    case 'buffer':
      return comp.params.clampDiode ? 'CMOS + ESD' : 'CMOS';
    default:
      return '';
  }
}

export function renderComponentSymbol(
  comp: ComponentSpec,
  stroke: string,
  fill: string,
  glow: number,
  region: string,
  vDrop: number,
  current: number,
  theme: 'dark' | 'light'
): React.ReactNode {
  const g = GRID;
  const sw = 2.2;
  const warmColor = theme === 'dark' ? '#fb923c' : '#ea580c';

  switch (comp.type) {
    case 'ground':
      return (
        <g stroke={stroke} strokeWidth={sw} strokeLinecap="round">
          <line x1={0} y1={0} x2={0} y2={12} />
          <line x1={-15} y1={12} x2={15} y2={12} />
          <line x1={-9} y1={19} x2={9} y2={19} />
          <line x1={-4} y1={26} x2={4} y2={26} />
        </g>
      );

    case 'resistor':
      return (
        <g>
          {glow > 0.06 && (
            <rect
              x={-28}
              y={-14}
              width={56}
              height={28}
              rx={10}
              fill={warmColor}
              opacity={glow * 0.34}
              style={{ filter: 'blur(6px)' }}
            />
          )}
          <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinejoin="round" strokeLinecap="round">
            <line x1={-g} y1={0} x2={-24} y2={0} />
            <polyline points="-24,0 -19,-10 -12,10 -5,-10 2,10 9,-10 16,10 22,-3 24,0" />
            <line x1={24} y1={0} x2={g} y2={0} />
          </g>
        </g>
      );

    case 'capacitor': {
      const pPos = vDrop >= 0;
      const chargeCol = pPos ? '#10b981' : '#f43f5e';
      const oppCol = pPos ? '#f43f5e' : '#10b981';
      return (
        <g>
          {glow > 0.04 && (
            <>
              <rect
                x={-11}
                y={-19}
                width={5}
                height={38}
                rx={2}
                fill={chargeCol}
                opacity={0.18 + glow * 0.7}
              />
              <rect
                x={6}
                y={-19}
                width={5}
                height={38}
                rx={2}
                fill={oppCol}
                opacity={0.18 + glow * 0.7}
              />
              <rect
                x={-4}
                y={-16}
                width={8}
                height={32}
                fill={chargeCol}
                opacity={glow * 0.14}
              />
            </>
          )}
          <g stroke={stroke} strokeWidth={sw} strokeLinecap="round">
            <line x1={-g} y1={0} x2={-6} y2={0} />
            <line x1={6} y1={0} x2={g} y2={0} />
            <line x1={-6} y1={-19} x2={-6} y2={19} strokeWidth={3} />
            <line x1={6} y1={-19} x2={6} y2={19} strokeWidth={3} />
          </g>
        </g>
      );
    }

    case 'inductor': {
      const fieldCol = current >= 0 ? '#38bdf8' : '#a78bfa';
      return (
        <g>
          {glow > 0.05 && (
            <ellipse
              cx={0}
              cy={0}
              rx={30}
              ry={12 + glow * 10}
              fill="none"
              stroke={fieldCol}
              strokeWidth={1.6 + glow * 1.4}
              opacity={0.22 + glow * 0.55}
              strokeDasharray="5 3"
            />
          )}
          <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round">
            <line x1={-g} y1={0} x2={-28} y2={0} />
            <path d="M-28,0 A7,9 0 0,1 -14,0 A7,9 0 0,1 0,0 A7,9 0 0,1 14,0 A7,9 0 0,1 28,0" />
            <line x1={28} y1={0} x2={g} y2={0} />
          </g>
        </g>
      );
    }

    case 'voltage_source':
    case 'current_source': {
      const isV = comp.type === 'voltage_source';
      const wType = comp.params.waveform;
      return (
        <g>
          <line x1={-g} y1={0} x2={-22} y2={0} stroke={stroke} strokeWidth={sw} />
          <line x1={22} y1={0} x2={g} y2={0} stroke={stroke} strokeWidth={sw} />
          <circle cx={0} cy={0} r={22} fill={fill} stroke={stroke} strokeWidth={sw} />
          {isV ? (
            wType === 'sine' ? (
              <path
                d="M-11,0 C-7,-10 -2,-10 0,0 C2,10 7,10 11,0"
                fill="none"
                stroke="#38bdf8"
                strokeWidth={2.2}
                strokeLinecap="round"
              />
            ) : wType === 'am' ? (
              <g fill="none" strokeLinecap="round" strokeLinejoin="round">
                <path
                  d="M-13,-3 Q0,-12 13,-3 M-13,3 Q0,12 13,3"
                  stroke="#38bdf8"
                  strokeWidth={1.1}
                  opacity={0.55}
                />
                <polyline
                  points="-12,0 -9,-4 -6,4 -3,-8 0,9 3,-8 6,4 9,-4 12,0"
                  stroke="#38bdf8"
                  strokeWidth={1.7}
                />
              </g>
            ) : wType === 'pulse' || wType === 'pwm' ? (
              <polyline
                points="-11,6 -11,-6 -2,-6 -2,6 6,6 6,-6 11,-6"
                fill="none"
                stroke="#f59e0b"
                strokeWidth={2}
                strokeLinejoin="round"
              />
            ) : wType === 'step' ? (
              <polyline
                points="-11,6 -2,6 -2,-6 11,-6"
                fill="none"
                stroke="#10b981"
                strokeWidth={2}
                strokeLinejoin="round"
              />
            ) : (
              <g stroke={stroke} strokeWidth={2} strokeLinecap="round">
                <line x1={-12} y1={0} x2={-4} y2={0} />
                <line x1={-8} y1={-4} x2={-8} y2={4} />
                <line x1={5} y1={0} x2={12} y2={0} />
              </g>
            )
          ) : (
            <g stroke={stroke} strokeWidth={2} fill={stroke}>
              <line x1={-10} y1={0} x2={8} y2={0} />
              <polygon points="10,0 3,-5 3,5" />
            </g>
          )}
        </g>
      );
    }

    case 'switch': {
      const closed = region === 'closed';
      return (
        <g stroke={stroke} strokeWidth={sw} strokeLinecap="round">
          <line x1={-g} y1={0} x2={-18} y2={0} />
          <line x1={18} y1={0} x2={g} y2={0} />
          <circle cx={-16} cy={0} r={3.5} fill={fill} />
          <circle cx={16} cy={0} r={3.5} fill={fill} />
          <line
            x1={-13}
            y1={-1}
            x2={closed ? 14 : 11}
            y2={closed ? -1 : -18}
            stroke={closed ? '#10b981' : '#f43f5e'}
            strokeWidth={2.8}
          />
        </g>
      );
    }

    case 'diode':
    case 'led':
    case 'zener': {
      const on = region === 'forward' || region === 'breakdown';
      const glowCol =
        comp.type === 'led'
          ? comp.params.color ?? '#22c55e'
          : region === 'breakdown'
          ? '#f43f5e'
          : '#10b981';
      return (
        <g>
          {on && glow > 0.05 && (
            <circle
              cx={0}
              cy={0}
              r={18 + glow * 10}
              fill={glowCol}
              opacity={0.18 + glow * 0.4}
              style={{ filter: 'blur(6px)' }}
            />
          )}
          <g stroke={on ? glowCol : stroke} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round">
            <line x1={-g} y1={0} x2={-13} y2={0} stroke={stroke} />
            <line x1={13} y1={0} x2={g} y2={0} stroke={stroke} />
            <polygon points="-13,-13 -13,13 13,0" fill={on ? glowCol : fill} fillOpacity={on ? 0.45 : 1} />
            {comp.type === 'zener' ? (
              <polyline points="19,-15 13,-13 13,13 7,15" fill="none" />
            ) : (
              <line x1={13} y1={-13} x2={13} y2={13} />
            )}
          </g>
          {comp.type === 'led' && (
            <g stroke={glowCol} strokeWidth={1.6} opacity={0.5 + glow * 0.5}>
              <line x1={-3} y1={-16} x2={6} y2={-25} />
              <line x1={5} y1={-12} x2={14} y2={-21} />
            </g>
          )}
        </g>
      );
    }

    case 'opamp': {
      const clampCol =
        region === 'clamped_pos' || region === 'clamped_neg'
          ? '#f43f5e'
          : '#10b981';
      return (
        <g>
          <line x1={-2 * g} y1={-g} x2={-g} y2={-g} stroke={stroke} strokeWidth={sw} />
          <line x1={-2 * g} y1={g} x2={-g} y2={g} stroke={stroke} strokeWidth={sw} />
          <line x1={g} y1={0} x2={2 * g} y2={0} stroke={stroke} strokeWidth={sw} />
          <polygon
            points={`${-g},${-1.5 * g} ${-g},${1.5 * g} ${g},0`}
            fill={fill}
            stroke={glow > 0.85 ? clampCol : stroke}
            strokeWidth={sw + 0.3}
            strokeLinejoin="round"
          />
          <text x={-g + 12} y={-g + 6} fill={stroke} fontSize="20" fontWeight="600">
            −
          </text>
          <text x={-g + 12} y={g + 7} fill={stroke} fontSize="20" fontWeight="600">
            +
          </text>
        </g>
      );
    }

    case 'buffer': {
      const isHigh = region === 'high';
      const isLow = region === 'low';
      const strokeCol = isHigh ? '#10b981' : stroke;
      return (
        <g>
          <line x1={-g} y1={0} x2={-22} y2={0} stroke={stroke} strokeWidth={sw} />
          <line x1={24} y1={0} x2={g} y2={0} stroke={stroke} strokeWidth={sw} />
          <polygon
            points="-22,-23 -22,23 24,0"
            fill={isHigh ? 'rgba(16, 185, 129, 0.14)' : fill}
            stroke={isLow ? stroke : strokeCol}
            strokeWidth={sw + 0.3}
            strokeLinejoin="round"
          />
          {comp.params.clampDiode && (
            <g stroke={theme === 'dark' ? '#94a3b8' : '#64748b'} strokeWidth={1.3} fill="none">
              <circle cx={-28} cy={0} r={2.2} fill={theme === 'dark' ? '#94a3b8' : '#64748b'} stroke="none" />
            </g>
          )}
        </g>
      );
    }

    case 'bjt': {
      const isNpn = comp.params.polarity === 'npn';
      const active = region === 'active' || region === 'saturation';
      const cCol = region === 'saturation' ? '#f59e0b' : active ? '#10b981' : stroke;
      return (
        <g>
          <circle
            cx={8}
            cy={0}
            r={31}
            fill={fill}
            stroke={active ? cCol : stroke}
            strokeWidth={active ? 2.4 : 1.6}
            fillOpacity={0.95}
          />
          {active && glow > 0.1 && (
            <circle cx={8} cy={0} r={33} fill={cCol} opacity={glow * 0.15} style={{ filter: 'blur(6px)' }} />
          )}
          <g stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
            <line x1={-g} y1={0} x2={-4} y2={0} />
            <line x1={-4} y1={-19} x2={-4} y2={19} strokeWidth={3.2} />
            {/* Collector */}
            <polyline points={`-4,-9 24,-28 ${g},-28 ${g},${-g}`} fill="none" />
            {/* Emitter */}
            <polyline points={`-4,9 24,28 ${g},28 ${g},${g}`} fill="none" />
            {/* Emitter arrow */}
            {isNpn ? (
              <polygon points="21,26 11,24 16,17" fill={active ? cCol : stroke} stroke="none" />
            ) : (
              <polygon points="1,12 11,14 6,21" fill={active ? cCol : stroke} stroke="none" />
            )}
          </g>
        </g>
      );
    }

    case 'mosfet': {
      const isNmos = comp.params.polarity === 'nmos';
      const conducting = region === 'triode' || region === 'saturation';
      const chCol = region === 'triode' ? '#06b6d4' : region === 'saturation' ? '#f59e0b' : stroke;
      return (
        <g>
          <circle
            cx={10}
            cy={0}
            r={32}
            fill={fill}
            stroke={conducting ? chCol : stroke}
            strokeWidth={conducting ? 2.4 : 1.6}
            fillOpacity={0.95}
          />
          {conducting && glow > 0.08 && (
            <line
              x1={4}
              y1={-19}
              x2={4}
              y2={19}
              stroke={chCol}
              strokeWidth={7}
              opacity={0.28 + glow * 0.45}
              style={{ filter: 'blur(3px)' }}
            />
          )}
          <g stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
            {/* Gate */}
            <line x1={-g} y1={0} x2={-5} y2={0} />
            <line x1={-5} y1={-18} x2={-5} y2={18} strokeWidth={2.6} />
            {/* Channel bar (segmented) */}
            <line x1={4} y1={-20} x2={4} y2={-9} stroke={chCol} strokeWidth={3} />
            <line x1={4} y1={-5} x2={4} y2={5} stroke={chCol} strokeWidth={3} />
            <line x1={4} y1={9} x2={4} y2={20} stroke={chCol} strokeWidth={3} />
            {/* Drain */}
            <polyline points={`4,-15 ${g},-15 ${g},${-g}`} fill="none" />
            {/* Source */}
            <polyline points={`4,15 ${g},15 ${g},${g}`} fill="none" />
            {/* Substrate arrow */}
            {isNmos ? (
              <polygon points="5,0 14,-5 14,5" fill={chCol} stroke="none" />
            ) : (
              <polygon points="15,0 6,-5 6,5" fill={chCol} stroke="none" />
            )}
          </g>
        </g>
      );
    }
  }
}

export const CircuitCanvas: React.FC<Props> = ({
  spec,
  trace,
  frame,
  theme,
  flowMode,
  showVoltages,
  focusComponentId,
  onProbeNode,
  onProbeComponent,
}) => {
  const baseBounds = useMemo(() => getBounds(spec), [spec]);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const dragRef = useRef<{ active: boolean; sx: number; sy: number; px: number; py: number }>({
    active: false,
    sx: 0,
    sy: 0,
    px: 0,
    py: 0,
  });

  const vb = useMemo(() => {
    const w = baseBounds.w / zoom;
    const h = baseBounds.h / zoom;
    const cx = baseBounds.x + baseBounds.w / 2 - pan.x;
    const cy = baseBounds.y + baseBounds.h / 2 - pan.y;
    return `${cx - w / 2} ${cy - h / 2} ${w} ${h}`;
  }, [baseBounds, zoom, pan]);

  const stroke = theme === 'dark' ? '#e2e8f0' : '#1e293b';
  const fill = theme === 'dark' ? '#131c2e' : '#ffffff';
  const dotColor = flowMode === 'conventional' ? 'var(--dot-conv)' : 'var(--dot-elec)';
  const flowSign = flowMode === 'conventional' ? 1 : -1;

  // Build unique net-label positions for voltage pills
  const netLabelV = useMemo(() => {
    return spec.netLabels.map((nl) => {
      const nid = trace.netlist.labelToNet.get(nl.name) ?? 0;
      const v = nid <= 0 ? 0 : trace.nodeVoltages[nid][frame];
      return { ...nl, nid, v };
    });
  }, [spec.netLabels, trace, frame]);

  // Compute current dots along every wire segment using deterministic cumulative phase
  const dotSpacing = 0.65; // grid units between adjacent dots
  const wireDots = useMemo(() => {
    const out: Array<{ x: number; y: number; r: number; key: string }> = [];
    const maxI = trace.maxAbsCurrent;
    for (let s = 0; s < trace.netlist.segments.length; s++) {
      const seg = trace.netlist.segments[s];
      const iVal = trace.segmentCurrents[s][frame];
      if (Math.abs(iVal) < Math.max(1e-6, maxI * 0.002)) continue;
      const len = seg.length;
      if (len < 0.1) continue;
      const rawPhase = trace.segmentPhases[s][frame] * flowSign;
      const offset = ((rawPhase % dotSpacing) + dotSpacing) % dotSpacing;
      const ux = (seg.x2 - seg.x1) / len;
      const uy = (seg.y2 - seg.y1) / len;
      const norm = Math.min(1, Math.log10(1 + Math.abs(iVal) / Math.max(1e-4, maxI * 0.02)) / Math.log10(51));
      const r = 2.6 + norm * 1.9;
      for (let d = offset; d <= len - 0.01; d += dotSpacing) {
        out.push({
          x: (seg.x1 + ux * d) * GRID,
          y: (seg.y1 + uy * d) * GRID,
          r,
          key: `wd-${s}-${d.toFixed(2)}`,
        });
      }
    }
    return out;
  }, [trace, frame, flowSign]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    dragRef.current = { active: true, sx: e.clientX, sy: e.clientY, px: pan.x, py: pan.y };
  };
  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragRef.current.active) return;
    const svg = e.currentTarget;
    const rect = svg.getBoundingClientRect();
    const scaleX = baseBounds.w / zoom / Math.max(1, rect.width);
    const scaleY = baseBounds.h / zoom / Math.max(1, rect.height);
    const dx = (e.clientX - dragRef.current.sx) * scaleX;
    const dy = (e.clientY - dragRef.current.sy) * scaleY;
    setPan({ x: dragRef.current.px + dx, y: dragRef.current.py + dy });
  };
  const handlePointerUp = () => {
    dragRef.current.active = false;
  };
  const svgRef = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      setZoom((z) => Math.max(0.55, Math.min(2.8, z * factor)));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <div className="canvas-wrap">
      <div className="canvas-hud-tl">
        <div className="voltage-legend">
          <span className="mono">{formatSI(trace.voltageRange[0], 'V', 1)}</span>
          <div className="voltage-bar" />
          <span className="mono">{formatSI(trace.voltageRange[1], 'V', 1)}</span>
        </div>
        <div className="voltage-legend">
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: dotColor,
              display: 'inline-block',
            }}
          />
          <span>{flowMode === 'conventional' ? 'Conventional (+ → −)' : 'Electron Flow (− → +)'}</span>
        </div>
      </div>

      <div className="canvas-hud-tr">
        <button
          className="icon-btn"
          title="Zoom in"
          onClick={() => setZoom((z) => Math.min(2.8, z * 1.18))}
        >
          <ZoomIn size={14} />
        </button>
        <button
          className="icon-btn"
          title="Zoom out"
          onClick={() => setZoom((z) => Math.max(0.55, z / 1.18))}
        >
          <ZoomOut size={14} />
        </button>
        <button
          className="icon-btn"
          title="Reset view"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
        >
          <Maximize2 size={13} />
        </button>
      </div>

      <svg
        ref={svgRef}
        viewBox={vb}
        width="100%"
        height="100%"
        style={{ display: 'block', userSelect: 'none', touchAction: 'none' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          handlePointerUp();
          setHover(null);
        }}
      >
        {/* 1. Voltage-colored wires */}
        <g strokeLinecap="round">
          {trace.netlist.segments.map((seg) => {
            const v = seg.netId <= 0 ? 0 : trace.nodeVoltages[seg.netId][frame];
            const col = voltageToColor(v, trace.voltageRange, theme);
            return (
              <g key={seg.id}>
                <line
                  x1={seg.x1 * GRID}
                  y1={seg.y1 * GRID}
                  x2={seg.x2 * GRID}
                  y2={seg.y2 * GRID}
                  stroke={col}
                  strokeWidth={7}
                  opacity={theme === 'dark' ? 0.16 : 0.12}
                />
                <line
                  x1={seg.x1 * GRID}
                  y1={seg.y1 * GRID}
                  x2={seg.x2 * GRID}
                  y2={seg.y2 * GRID}
                  stroke={col}
                  strokeWidth={3.2}
                />
              </g>
            );
          })}
        </g>

        {/* 2. Junction dots */}
        {trace.netlist.junctions.map((j, idx) => {
          const v = j.netId <= 0 ? 0 : trace.nodeVoltages[j.netId][frame];
          const col = voltageToColor(v, trace.voltageRange, theme);
          return <circle key={`j-${idx}`} cx={j.x * GRID} cy={j.y * GRID} r={5} fill={col} />;
        })}

        {/* 3. Animated current dots */}
        <g pointerEvents="none">
          {wireDots.map((d) => (
            <circle key={d.key} cx={d.x} cy={d.y} r={d.r} fill={dotColor} opacity={0.95} />
          ))}
        </g>

        {/* 4. Components */}
        {spec.components.map((comp) => {
          const tr = trace.components.get(comp.id);
          const vDrop = tr ? tr.voltage[frame] : 0;
          const cur = tr ? tr.current[frame] : 0;
          const glow = tr ? tr.glow[frame] : 0;
          const region = tr ? tr.region[frame] : 'linear';
          const badge = comp.type !== 'ground' ? regionBadge(region) : null;
          const isFocused = focusComponentId === comp.id;

          const transform = `translate(${comp.grid.x * GRID}, ${comp.grid.y * GRID}) rotate(${comp.grid.rotation})${
            comp.grid.flip ? ' scale(1, -1)' : ''
          }`;

          // Smart label placement with generous clearance away from plates, coils, and rings
          const isVert = comp.grid.rotation === 90 || comp.grid.rotation === 270;
          const isRotMosfet = comp.type === 'mosfet' && isVert;
          const labelX =
            comp.grid.x * GRID +
            (isRotMosfet
              ? -44
              : isVert
              ? comp.type === 'opamp'
                ? 0
                : 32
              : 0);
          const labelY =
            comp.grid.y * GRID +
            (isRotMosfet
              ? 36
              : isVert
              ? -4
              : comp.type === 'opamp'
              ? -1.68 * GRID
              : comp.type === 'ground'
              ? 42
              : -42);

          const textAnchor = isRotMosfet
            ? 'end'
            : isVert && comp.type !== 'opamp'
            ? 'start'
            : 'middle';
          const sub = paramSubtitle(comp);

          // Badge placement kept cleanly clear of wires, circles, and labels
          const badgePos =
            comp.type === 'opamp'
              ? { x: comp.grid.x * GRID - 16, y: comp.grid.y * GRID }
              : comp.type === 'buffer'
              ? { x: comp.grid.x * GRID, y: comp.grid.y * GRID + 36 }
              : isRotMosfet
              ? { x: comp.grid.x * GRID + 54, y: comp.grid.y * GRID + 38 }
              : comp.type === 'bjt'
              ? { x: comp.grid.x * GRID + 8, y: comp.grid.y * GRID + 47 }
              : comp.type === 'switch'
              ? { x: comp.grid.x * GRID, y: comp.grid.y * GRID + 24 }
              : { x: comp.grid.x * GRID, y: comp.grid.y * GRID + 48 };
          const badgeW = badge ? Math.max(40, badge.short.length * 6.8 + 14) : 40;

          return (
            <g
              key={comp.id}
              style={{ cursor: comp.type === 'ground' ? 'default' : 'pointer' }}
              onClick={(e) => {
                e.stopPropagation();
                if (comp.type !== 'ground' && onProbeComponent) {
                  onProbeComponent(comp.id, `I_${comp.label}`);
                }
              }}
              onPointerEnter={() => {
                if (!tr) return;
                const rows: Array<{ k: string; v: string }> = [
                  {
                    k: comp.type === 'opamp' || comp.type === 'buffer' ? 'V_out' : 'Voltage',
                    v: formatSI(vDrop, 'V', 3),
                  },
                  { k: 'Current', v: formatSI(cur, 'A', 3) },
                  { k: 'Power', v: formatSI(tr.power[frame], 'W', 3) },
                ];
                if (comp.type === 'capacitor') {
                  rows.push({ k: 'Charge', v: formatSI(tr.storage[frame], 'C', 2) });
                  rows.push({ k: 'Energy', v: formatSI(tr.energy[frame], 'J', 2) });
                } else if (comp.type === 'inductor') {
                  rows.push({ k: 'Flux', v: formatSI(tr.storage[frame], 'Wb', 2) });
                  rows.push({ k: 'Energy', v: formatSI(tr.energy[frame], 'J', 2) });
                }
                if (badge) rows.push({ k: 'Region', v: badge.short });
                setHover({
                  title: `${comp.label}`,
                  subtitle: sub || comp.type,
                  rows,
                });
              }}
              onPointerLeave={() => setHover(null)}
            >
              {/* Soft event focus glow behind symbol (never cuts through labels) */}
              {isFocused && (
                <circle
                  cx={comp.grid.x * GRID}
                  cy={comp.grid.y * GRID}
                  r={comp.type === 'opamp' ? 68 : 34}
                  fill="#f59e0b"
                  opacity={theme === 'dark' ? 0.14 : 0.11}
                  stroke="#f59e0b"
                  strokeWidth={2}
                  strokeOpacity={0.55}
                  style={{ filter: 'blur(2px)' }}
                />
              )}

              <g transform={transform}>
                {renderComponentSymbol(comp, stroke, fill, glow, region, vDrop, cur, theme)}
              </g>

              {/* Component label & value */}
              {comp.type !== 'ground' && (
                <g pointerEvents="none">
                  <text
                    x={labelX}
                    y={labelY}
                    textAnchor={textAnchor}
                    fontSize={12.5}
                    fontWeight={700}
                    fill={theme === 'dark' ? '#f8fafc' : '#0f172a'}
                  >
                    {comp.label}
                  </text>
                  {sub && (
                    <text
                      x={labelX}
                      y={labelY + 14}
                      textAnchor={textAnchor}
                      fontSize={10.5}
                      fontFamily="JetBrains Mono, monospace"
                      fill={theme === 'dark' ? '#94a3b8' : '#475569'}
                    >
                      {sub}
                    </text>
                  )}
                </g>
              )}

              {/* Operating region pill for active semiconductors & switches */}
              {badge &&
                (comp.type === 'bjt' ||
                  comp.type === 'mosfet' ||
                  comp.type === 'opamp' ||
                  comp.type === 'buffer' ||
                  comp.type === 'switch') && (
                  <g
                    transform={`translate(${badgePos.x}, ${badgePos.y})`}
                    pointerEvents="none"
                  >
                    <rect
                      x={-badgeW / 2}
                      y={-9}
                      width={badgeW}
                      height={17}
                      rx={8.5}
                      fill={badge.color}
                      opacity={0.94}
                    />
                    <text
                      x={0}
                      y={2.5}
                      textAnchor="middle"
                      fontSize={9}
                      fontWeight={700}
                      fontFamily="JetBrains Mono, monospace"
                      fill="#04130f"
                    >
                      {badge.short}
                    </text>
                  </g>
                )}
            </g>
          );
        })}

        {/* 5. Floating node voltage pills */}
        {showVoltages &&
          netLabelV.map((nl) => {
            const col = voltageToColor(nl.v, trace.voltageRange, theme);
            const text = `${nl.name}: ${formatSI(nl.v, 'V', 2)}`;
            const w = Math.max(76, text.length * 6.8 + 14);
            return (
              <g
                key={nl.id}
                transform={`translate(${nl.x * GRID}, ${nl.y * GRID - 18})`}
                style={{ cursor: 'pointer' }}
                onClick={(e) => {
                  e.stopPropagation();
                  onProbeNode?.(nl.name);
                }}
                onPointerEnter={() =>
                  setHover({
                    title: `Node ${nl.name}`,
                    subtitle: 'Click to toggle on scope',
                    rows: [{ k: 'Voltage', v: formatSI(nl.v, 'V', 4) }],
                  })
                }
                onPointerLeave={() => setHover(null)}
              >
                <rect
                  x={-w / 2}
                  y={-12}
                  width={w}
                  height={20}
                  rx={6}
                  fill={theme === 'dark' ? 'rgba(9, 13, 22, 0.9)' : 'rgba(255, 255, 255, 0.94)'}
                  stroke={col}
                  strokeWidth={1.5}
                />
                <text
                  x={0}
                  y={1.5}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={600}
                  fontFamily="JetBrains Mono, monospace"
                  fill={col}
                >
                  {text}
                </text>
              </g>
            );
          })}
      </svg>

      {hover && (
        <div className="hover-tooltip">
          <div className="tooltip-title">
            <span>{hover.title}</span>
            {hover.subtitle && (
              <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                {hover.subtitle}
              </span>
            )}
          </div>
          {hover.rows.map((r) => (
            <div key={r.k} className="tooltip-row">
              <span>{r.k}</span>
              <span className="mono" style={{ color: 'var(--text-primary)' }}>
                {r.v}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
