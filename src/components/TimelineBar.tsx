import React from 'react';
import {
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
} from 'lucide-react';
import type { CircuitSpec } from '../schema/circuit';
import { formatTime } from '../utils/formatting';

interface Props {
  spec: CircuitSpec;
  times: Float64Array;
  frame: number;
  playing: boolean;
  loop: boolean;
  speed: number;
  onTogglePlay: () => void;
  onSeekFrame: (frame: number) => void;
  onToggleLoop: () => void;
  onChangeSpeed: (speed: number) => void;
  activeEventIdx: number;
  onSelectEvent: (idx: number) => void;
}

export const TimelineBar: React.FC<Props> = ({
  spec,
  times,
  frame,
  playing,
  loop,
  speed,
  onTogglePlay,
  onSeekFrame,
  onToggleLoop,
  onChangeSpeed,
  activeEventIdx,
  onSelectEvent,
}) => {
  const maxFrame = Math.max(1, times.length - 1);
  const tCur = times[frame] ?? 0;
  const duration = times[maxFrame] ?? spec.simulation.duration;

  return (
    <div className="timeline-bar">
      <div className="transport-btns">
        <button
          className="icon-btn jump-btn"
          title="Restart (Home)"
          onClick={() => onSeekFrame(0)}
        >
          <SkipBack size={13} />
        </button>
        <button
          className="icon-btn"
          title="Step back (←)"
          onClick={() => onSeekFrame(Math.max(0, frame - 1))}
        >
          <StepBack size={13} />
        </button>
        <button
          className="play-btn"
          title={playing ? 'Pause (Space)' : 'Play (Space)'}
          onClick={onTogglePlay}
        >
          {playing ? <Pause size={15} /> : <Play size={15} style={{ marginLeft: 1 }} />}
        </button>
        <button
          className="icon-btn"
          title="Step forward (→)"
          onClick={() => onSeekFrame(Math.min(maxFrame, frame + 1))}
        >
          <StepForward size={13} />
        </button>
        <button
          className="icon-btn jump-btn"
          title="Jump to end"
          onClick={() => onSeekFrame(maxFrame)}
        >
          <SkipForward size={13} />
        </button>
        <button
          className={`icon-btn ${loop ? 'active' : ''}`}
          title="Loop playback"
          onClick={onToggleLoop}
        >
          <Repeat size={13} />
        </button>
      </div>

      <div className="scrubber-zone">
        <div className="scrubber-track-wrap">
          <input
            type="range"
            className="scrubber-range"
            min={0}
            max={maxFrame}
            step={1}
            value={frame}
            aria-label="Simulation time scrubber"
            onChange={(e) => onSeekFrame(Number(e.target.value))}
          />
          {spec.events.map((ev, idx) => {
            const pct = Math.max(0, Math.min(100, (ev.t / duration) * 100));
            return (
              <button
                key={`${ev.label}-${idx}`}
                className={`event-marker-pin ${activeEventIdx === idx ? 'active' : ''}`}
                style={{ left: `${pct}%` }}
                title={`${ev.label} @ ${formatTime(ev.t)}`}
                onClick={() => onSelectEvent(idx)}
              />
            );
          })}
        </div>
        <div className="scrubber-meta mono">
          <span className="scrubber-time">
            t = <strong style={{ color: 'var(--text-primary)' }}>{formatTime(tCur)}</strong>
            <span className="scrubber-total-inline"> / {formatTime(duration)}</span>
          </span>
          <span className="scrubber-frames">
            Frame {frame + 1}/{maxFrame + 1} · Total {formatTime(duration)}
          </span>
        </div>
      </div>

      <select
        className="speed-select mono"
        value={speed}
        aria-label="Playback speed"
        onChange={(e) => onChangeSpeed(Number(e.target.value))}
      >
        <option value={0.1}>0.1×</option>
        <option value={0.25}>0.25×</option>
        <option value={0.5}>0.5×</option>
        <option value={1}>1×</option>
        <option value={2}>2×</option>
      </select>
    </div>
  );
};
