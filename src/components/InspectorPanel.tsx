import React from 'react';
import { BookOpen, Bookmark, RotateCcw, Sliders, Sparkles } from 'lucide-react';
import type { CircuitSpec, ControlSpec } from '../schema/circuit';
import { formatSI, formatTime } from '../utils/formatting';

interface Props {
  baseSpec: CircuitSpec;
  effectiveSpec: CircuitSpec;
  overrides: Record<string, Record<string, number | boolean>>;
  activePresetId: string | null;
  activeEventIdx: number;
  onApplyPreset: (presetId: string) => void;
  onChangeParam: (compId: string, param: string, value: number | boolean) => void;
  onReset: () => void;
  onSelectEvent: (idx: number) => void;
}

function getParamValue(spec: CircuitSpec, ctrl: ControlSpec): number | boolean {
  const comp = spec.components.find((c) => c.id === ctrl.componentId);
  if (!comp) return ctrl.kind === 'toggle' ? false : 0;
  const raw = (comp.params as Record<string, unknown>)[ctrl.param];
  if (ctrl.kind === 'toggle') return Boolean(raw);
  return typeof raw === 'number' ? raw : ctrl.min ?? 0;
}

function formatControlValue(ctrl: ControlSpec, val: number): string {
  if (!ctrl.unit) return val.toFixed(2);
  return formatSI(val, ctrl.unit, 2);
}

export const InspectorPanel: React.FC<Props> = ({
  baseSpec,
  effectiveSpec,
  overrides,
  activePresetId,
  activeEventIdx,
  onApplyPreset,
  onChangeParam,
  onReset,
  onSelectEvent,
}) => {
  const hasChanges = Object.keys(overrides).length > 0;
  const activeEvent = activeEventIdx >= 0 ? baseSpec.events[activeEventIdx] : null;

  return (
    <aside className="inspector">
      {/* Textbook citation & intuition summary */}
      <section className="insp-section">
        <div className="insp-heading">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <BookOpen size={12} /> Reference
          </span>
          <span className={`diff-badge ${baseSpec.difficulty.toLowerCase()}`}>
            {baseSpec.difficulty}
          </span>
        </div>
        <div className="source-cite">
          <strong>{baseSpec.source.book}</strong>
          {baseSpec.source.chapter && <div>{baseSpec.source.chapter}</div>}
          {baseSpec.source.figure && (
            <div style={{ opacity: 0.85 }}>{baseSpec.source.figure}</div>
          )}
        </div>
        <p className="summary-text">{baseSpec.summary}</p>
      </section>

      {/* Active timeline event callout */}
      {activeEvent && (
        <section className="insp-section">
          <div className="event-callout">
            <strong>
              {activeEvent.label} @ {formatTime(activeEvent.t)}
            </strong>
            <span>{activeEvent.description}</span>
          </div>
        </section>
      )}

      {/* Live Parameter Controls */}
      {baseSpec.controls.length > 0 && (
        <section className="insp-section">
          <div className="insp-heading">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Sliders size={12} /> Live Controls
            </span>
            {hasChanges && (
              <button
                className="icon-btn"
                style={{ height: 22, padding: '0 7px', fontSize: 10.5 }}
                onClick={onReset}
              >
                <RotateCcw size={10} /> Reset
              </button>
            )}
          </div>
          {baseSpec.controls.map((ctrl) => {
            const val = getParamValue(effectiveSpec, ctrl);
            if (ctrl.kind === 'toggle') {
              return (
                <div key={ctrl.id} className="toggle-row">
                  <span>{ctrl.label}</span>
                  <button
                    className={`icon-btn ${val ? 'active' : ''}`}
                    style={{ height: 26, minWidth: 64 }}
                    onClick={() => onChangeParam(ctrl.componentId, ctrl.param, !val)}
                  >
                    {val ? 'ON' : 'OFF'}
                  </button>
                </div>
              );
            }

            const numVal = Number(val);
            const min = ctrl.min ?? 0;
            const max = ctrl.max ?? 100;
            const isLog = ctrl.scale === 'log' && min > 0 && max > min;
            const sliderVal = isLog
              ? (Math.log(Math.max(min, numVal)) - Math.log(min)) /
                (Math.log(max) - Math.log(min))
              : numVal;

            return (
              <div key={ctrl.id} className="control-row">
                <div className="control-label-row">
                  <span>{ctrl.label}</span>
                  <span className="mono" style={{ color: 'var(--accent)' }}>
                    {formatControlValue(ctrl, numVal)}
                  </span>
                </div>
                <input
                  type="range"
                  className="control-range"
                  min={isLog ? 0 : min}
                  max={isLog ? 1 : max}
                  step={isLog ? 0.005 : ctrl.step ?? (max - min) / 100}
                  value={sliderVal}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    const next = isLog
                      ? Number((min * Math.pow(max / min, raw)).toPrecision(3))
                      : raw;
                    onChangeParam(ctrl.componentId, ctrl.param, next);
                  }}
                />
              </div>
            );
          })}
        </section>
      )}

      {/* Guided Experiment Presets */}
      {baseSpec.presets.length > 0 && (
        <section className="insp-section">
          <div className="insp-heading">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Sparkles size={12} /> Experiments
            </span>
          </div>
          <div className="preset-grid">
            {baseSpec.presets.map((p) => (
              <button
                key={p.id}
                className={`preset-btn ${activePresetId === p.id ? 'active' : ''}`}
                onClick={() => onApplyPreset(p.id)}
              >
                <div className="preset-label">{p.label}</div>
                <div className="preset-desc">{p.description}</div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Key Moments */}
      {baseSpec.events.length > 0 && (
        <section className="insp-section">
          <div className="insp-heading">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Bookmark size={12} /> Key Moments
            </span>
          </div>
          <div className="preset-grid">
            {baseSpec.events.map((ev, idx) => (
              <button
                key={`${ev.label}-${idx}`}
                className={`event-list-btn ${activeEventIdx === idx ? 'active' : ''}`}
                onClick={() => onSelectEvent(idx)}
              >
                <span className="mono" style={{ color: 'var(--accent-warn)', minWidth: 58 }}>
                  {formatTime(ev.t)}
                </span>
                <span>{ev.label}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Key Takeaways */}
      <section className="insp-section">
        <div className="insp-heading">Key Takeaways</div>
        <ul className="takeaway-list">
          {baseSpec.takeaways.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      </section>
    </aside>
  );
};
