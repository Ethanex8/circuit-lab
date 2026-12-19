import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity } from 'lucide-react';
import type { CircuitSpec, ProbeSpec } from '../schema/circuit';
import type { SimulationTrace } from '../engine/types';
import { formatSI, formatTime, sampleProbeSeries, unitForProbe } from '../utils/formatting';

interface Props {
  spec: CircuitSpec;
  trace: SimulationTrace;
  probes: ProbeSpec[];
  hiddenProbeIds: Set<string>;
  onToggleProbe: (id: string) => void;
  frame: number;
  onSeekFrame: (frame: number) => void;
  theme: 'dark' | 'light';
}

function niceRange(minVal: number, maxVal: number): [number, number] {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return [-1, 1];
  if (Math.abs(maxVal - minVal) < 1e-6) {
    const pad = Math.max(0.5, Math.abs(maxVal) * 0.2);
    return [minVal - pad, maxVal + pad];
  }
  const pad = (maxVal - minVal) * 0.1;
  return [minVal - pad, maxVal + pad];
}

function getScopeMetrics(width: number): {
  padL: number;
  padR: number;
  padT: number;
  padB: number;
  xTicks: number;
} {
  if (width < 360) {
    return { padL: 48, padR: 50, padT: 10, padB: 20, xTicks: 3 };
  }
  return { padL: 62, padR: 64, padT: 14, padB: 24, xTicks: 5 };
}

export const Oscilloscope: React.FC<Props> = ({
  spec,
  trace,
  probes,
  hiddenProbeIds,
  onToggleProbe,
  frame,
  onSeekFrame,
  theme,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const draggingRef = useRef(false);
  const [size, setSize] = useState({ w: 600, h: 160 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      const w = Math.max(120, Math.floor(r.width));
      const h = Math.max(90, Math.floor(r.height));
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const series = useMemo(() => {
    return probes.map((probe) => ({
      probe,
      data: sampleProbeSeries(trace, probe),
    }));
  }, [trace, probes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size.w * dpr;
    canvas.height = size.h * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const { padL, padR, padT, padB, xTicks } = getScopeMetrics(size.w);
    const plotW = Math.max(40, size.w - padL - padR);
    const plotH = Math.max(30, size.h - padT - padB);

    ctx.clearRect(0, 0, size.w, size.h);
    ctx.fillStyle = theme === 'dark' ? '#0b1120' : '#f8fafc';
    ctx.fillRect(padL, padT, plotW, plotH);

    // Compute independent V and I ranges
    let vMin = Infinity;
    let vMax = -Infinity;
    let iMin = Infinity;
    let iMax = -Infinity;
    let hasV = false;
    let hasI = false;

    for (const { probe, data } of series) {
      if (hiddenProbeIds.has(probe.id)) continue;
      const isCurrent = probe.kind === 'branchCurrent' || probe.kind === 'power';
      for (let k = 0; k < data.length; k++) {
        const y = data[k];
        if (isCurrent) {
          hasI = true;
          if (y < iMin) iMin = y;
          if (y > iMax) iMax = y;
        } else {
          hasV = true;
          if (y < vMin) vMin = y;
          if (y > vMax) vMax = y;
        }
      }
    }

    const [vLo, vHi] = hasV ? niceRange(vMin, vMax) : [-1, 1];
    const [iLo, iHi] = hasI ? niceRange(iMin, iMax) : [-0.01, 0.01];
    const snapZero = (v: number, span: number) => (Math.abs(v) < span * 0.005 ? 0 : v);

    // Grid lines
    const gridCol = theme === 'dark' ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.09)';
    const textCol = theme === 'dark' ? '#94a3b8' : '#475569';
    const currentAxisCol = theme === 'dark' ? '#f59e0b' : '#b45309';
    ctx.strokeStyle = gridCol;
    ctx.lineWidth = 1;
    ctx.font = '10px JetBrains Mono, monospace';

    // Horizontal grid + axis labels
    const yTicks = 4;
    for (let t = 0; t <= yTicks; t++) {
      const frac = t / yTicks;
      const y = padT + plotH * frac;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();

      if (hasV) {
        const vv = snapZero(vHi - frac * (vHi - vLo), vHi - vLo);
        ctx.fillStyle = textCol;
        ctx.textAlign = 'right';
        ctx.fillText(formatSI(vv, 'V', 1), padL - 7, y + 3);
      }
      if (hasI) {
        const ii = snapZero(iHi - frac * (iHi - iLo), iHi - iLo);
        ctx.fillStyle = currentAxisCol;
        ctx.textAlign = 'left';
        ctx.fillText(formatSI(ii, 'A', 1), padL + plotW + 7, y + 3);
      }
    }

    // Vertical grid + time ticks
    const dur = trace.times[trace.times.length - 1] || 1;
    ctx.textAlign = 'center';
    ctx.fillStyle = textCol;
    for (let t = 0; t <= xTicks; t++) {
      const frac = t / xTicks;
      const x = padL + plotW * frac;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      ctx.fillText(formatTime(dur * frac), x, padT + plotH + 14);
    }

    // Event marker dashed verticals
    for (const ev of spec.events) {
      const ex = padL + (ev.t / dur) * plotW;
      if (ex < padL || ex > padL + plotW) continue;
      ctx.save();
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(ex, padT);
      ctx.lineTo(ex, padT + plotH);
      ctx.stroke();
      ctx.restore();
    }

    // Zero line highlight
    if (hasV && vLo < 0 && vHi > 0) {
      const y0 = padT + ((vHi - 0) / (vHi - vLo)) * plotH;
      ctx.strokeStyle = theme === 'dark' ? 'rgba(226,232,240,0.22)' : 'rgba(15,23,42,0.2)';
      ctx.beginPath();
      ctx.moveTo(padL, y0);
      ctx.lineTo(padL + plotW, y0);
      ctx.stroke();
    }

    // Plot waveforms
    const n = trace.times.length;
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    for (const { probe, data } of series) {
      if (hiddenProbeIds.has(probe.id)) continue;
      const isCurrent = probe.kind === 'branchCurrent' || probe.kind === 'power';
      const lo = isCurrent ? iLo : vLo;
      const hi = isCurrent ? iHi : vHi;

      ctx.strokeStyle = probe.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let k = 0; k < n; k++) {
        const x = padL + (trace.times[k] / dur) * plotW;
        const y = padT + ((hi - data[k]) / (hi - lo)) * plotH;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // Cursor line & active dots
    const cx = padL + (frame / Math.max(1, n - 1)) * plotW;
    ctx.strokeStyle = theme === 'dark' ? '#f8fafc' : '#0f172a';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx, padT);
    ctx.lineTo(cx, padT + plotH);
    ctx.stroke();

    for (const { probe, data } of series) {
      if (hiddenProbeIds.has(probe.id)) continue;
      const isCurrent = probe.kind === 'branchCurrent' || probe.kind === 'power';
      const lo = isCurrent ? iLo : vLo;
      const hi = isCurrent ? iHi : vHi;
      const y = padT + ((hi - data[frame]) / (hi - lo)) * plotH;
      ctx.fillStyle = probe.color;
      ctx.beginPath();
      ctx.arc(cx, Math.max(padT + 2, Math.min(padT + plotH - 2, y)), 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = theme === 'dark' ? '#090d16' : '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Plot border
    ctx.strokeStyle = theme === 'dark' ? 'rgba(148,163,184,0.2)' : 'rgba(15,23,42,0.18)';
    ctx.lineWidth = 1;
    ctx.strokeRect(padL, padT, plotW, plotH);
  }, [size, series, hiddenProbeIds, frame, trace, spec.events, theme]);

  const scrubFromPointer = (clientX: number) => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const { padL, padR } = getScopeMetrics(rect.width);
    const plotW = Math.max(40, rect.width - padL - padR);
    const frac = Math.max(0, Math.min(1, (clientX - rect.left - padL) / plotW));
    const idx = Math.round(frac * (trace.times.length - 1));
    onSeekFrame(idx);
  };

  return (
    <div className="scope-panel">
      <div className="scope-header">
        <div className="scope-title">
          <Activity size={13} color="#10b981" />
          <span>Oscilloscope</span>
          <span className="scope-hint">· drag to scrub</span>
        </div>
        <div className="scope-channels">
          {series.map(({ probe, data }) => {
            const off = hiddenProbeIds.has(probe.id);
            const val = data[frame] ?? 0;
            return (
              <button
                key={probe.id}
                className={`channel-pill ${off ? 'off' : ''}`}
                onClick={() => onToggleProbe(probe.id)}
                title="Toggle waveform visibility"
              >
                <span className="channel-dot" style={{ background: probe.color }} />
                <span>{probe.label}</span>
                <span className="mono" style={{ color: probe.color }}>
                  {formatSI(val, unitForProbe(probe), 2)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div
        ref={wrapRef}
        className="scope-canvas-wrap"
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => {
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          scrubFromPointer(e.clientX);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) scrubFromPointer(e.clientX);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
      >
        <canvas ref={canvasRef} />
      </div>
    </div>
  );
};
