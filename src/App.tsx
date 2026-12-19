import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Columns2,
  Eye,
  EyeOff,
  Moon,
  PanelLeft,
  PanelRight,
  Rows2,
  Sun,
  Zap,
} from 'lucide-react';
import { CIRCUIT_LIBRARY } from './data/library';
import { applyOverrides, type ProbeSpec } from './schema/circuit';
import { simulateCircuit } from './engine/solver';
import { CircuitCanvas } from './components/CircuitCanvas';
import { Oscilloscope } from './components/Oscilloscope';
import { TimelineBar } from './components/TimelineBar';
import { InspectorPanel } from './components/InspectorPanel';
import { LibrarySidebar } from './components/LibrarySidebar';

const EXTRA_COLORS = ['#a78bfa', '#f472b6', '#2dd4bf', '#fb923c', '#84cc16'];

function isCompactViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth <= 1024 || window.innerHeight <= 580;
}

function isShortLandscape(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth >= 600 && window.innerHeight <= 580;
}

export const App: React.FC = () => {
  const [selectedId, setSelectedId] = useState<string>(
    () => new URLSearchParams(window.location.search).get('c') ?? CIRCUIT_LIBRARY[0]?.id ?? ''
  );
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [flowMode, setFlowMode] = useState<'conventional' | 'electron'>('conventional');
  const [showVoltages, setShowVoltages] = useState(true);
  const [isCompact, setIsCompact] = useState<boolean>(() => isCompactViewport());
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => !isCompactViewport());
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() => !isCompactViewport());
  const [stageLayout, setStageLayout] = useState<'stacked' | 'split'>(() =>
    isShortLandscape() ? 'split' : 'stacked'
  );
  const userPinnedLayoutRef = useRef(false);

  const [overrides, setOverrides] = useState<Record<string, Record<string, number | boolean>>>({});
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [extraProbes, setExtraProbes] = useState<ProbeSpec[]>([]);
  const [hiddenProbeIds, setHiddenProbeIds] = useState<Set<string>>(new Set());

  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState(1);

  const baseSpec = useMemo(
    () => CIRCUIT_LIBRARY.find((c) => c.id === selectedId) ?? CIRCUIT_LIBRARY[0],
    [selectedId]
  );

  // Apply theme to root element
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Adapt layout & drawer mode on resize / phone rotation
  useEffect(() => {
    const onResize = () => {
      const compactNow = isCompactViewport();
      setIsCompact((prev) => {
        if (prev !== compactNow && compactNow) {
          // Entering compact mode: collapse drawers so the circuit isn't covered
          setSidebarOpen(false);
          setInspectorOpen(false);
        }
        return compactNow;
      });
      if (!userPinnedLayoutRef.current) {
        setStageLayout(isShortLandscape() ? 'split' : 'stacked');
      }
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((open) => {
      const next = !open;
      if (next && isCompactViewport()) {
        setInspectorOpen(false);
      }
      return next;
    });
  }, []);

  const toggleInspector = useCallback(() => {
    setInspectorOpen((open) => {
      const next = !open;
      if (next && isCompactViewport()) {
        setSidebarOpen(false);
      }
      return next;
    });
  }, []);

  const closeDrawers = useCallback(() => {
    setSidebarOpen(false);
    setInspectorOpen(false);
  }, []);

  const toggleStageLayout = useCallback(() => {
    userPinnedLayoutRef.current = true;
    setStageLayout((l) => (l === 'split' ? 'stacked' : 'split'));
  }, []);

  // Reset overrides & probes when switching circuits
  const selectCircuit = useCallback((id: string) => {
    const next = CIRCUIT_LIBRARY.find((c) => c.id === id);
    if (!next) return;
    setSelectedId(id);
    setOverrides({});
    setActivePresetId(next.presets[0]?.id ?? null);
    setExtraProbes([]);
    setHiddenProbeIds(new Set());
    setFrame(0);
    setSpeed(next.simulation.defaultSpeed ?? 1);
    setPlaying(true);
    if (isCompactViewport()) {
      setSidebarOpen(false);
    }
    const url = new URL(window.location.href);
    url.searchParams.set('c', id);
    window.history.replaceState(null, '', url.toString());
  }, []);

  useEffect(() => {
    if (baseSpec) {
      setActivePresetId(baseSpec.presets[0]?.id ?? null);
      setSpeed(baseSpec.simulation.defaultSpeed ?? 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const effectiveSpec = useMemo(
    () => applyOverrides(baseSpec, overrides),
    [baseSpec, overrides]
  );

  const trace = useMemo(() => simulateCircuit(effectiveSpec), [effectiveSpec]);
  const maxFrame = Math.max(1, trace.times.length - 1);

  // Clamp frame if trace length changes
  useEffect(() => {
    setFrame((f) => Math.min(f, maxFrame));
  }, [maxFrame]);

  // Playback rAF loop (~8 second wall-clock sweep at 1x speed)
  const frameFloatRef = useRef(0);
  useEffect(() => {
    frameFloatRef.current = frame;
  }, [frame]);

  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dtSec = Math.min(0.1, (now - last) / 1000);
      last = now;
      const sweepSec = 8.0; // comfortable intuitive pace at 1x
      const dFrames = (dtSec / sweepSec) * maxFrame * speed;
      let next = frameFloatRef.current + dFrames;
      if (next >= maxFrame) {
        if (loop) {
          next = next % maxFrame;
        } else {
          next = maxFrame;
          setPlaying(false);
        }
      }
      frameFloatRef.current = next;
      setFrame(Math.round(next));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, speed, loop, maxFrame]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        setPlaying(false);
        setFrame((f) => Math.min(maxFrame, f + (e.shiftKey ? 10 : 1)));
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        setPlaying(false);
        setFrame((f) => Math.max(0, f - (e.shiftKey ? 10 : 1)));
      } else if (e.code === 'Home') {
        e.preventDefault();
        setFrame(0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [maxFrame]);

  const allProbes = useMemo(
    () => [...baseSpec.probes, ...extraProbes],
    [baseSpec.probes, extraProbes]
  );

  // Active event closest to current playhead
  const tCur = trace.times[frame] ?? 0;
  const activeEventIdx = useMemo(() => {
    const windowSec = (trace.times[maxFrame] || 1) * 0.04;
    let best = -1;
    let bestDist = windowSec;
    baseSpec.events.forEach((ev, idx) => {
      const d = Math.abs(ev.t - tCur);
      if (d < bestDist) {
        bestDist = d;
        best = idx;
      }
    });
    return best;
  }, [baseSpec.events, tCur, trace.times, maxFrame]);

  const handleToggleProbe = (id: string) => {
    setHiddenProbeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleProbeNode = (netName: string) => {
    const existing = allProbes.find((p) => p.kind === 'nodeVoltage' && p.target === netName);
    if (existing) {
      handleToggleProbe(existing.id);
      return;
    }
    const color = EXTRA_COLORS[extraProbes.length % EXTRA_COLORS.length];
    setExtraProbes((prev) => [
      ...prev,
      { id: `extra_v_${netName}`, label: netName, color, kind: 'nodeVoltage', target: netName },
    ]);
  };

  const handleProbeComponent = (compId: string, label: string) => {
    const existing = allProbes.find((p) => p.kind === 'branchCurrent' && p.target === compId);
    if (existing) {
      handleToggleProbe(existing.id);
      return;
    }
    const color = EXTRA_COLORS[extraProbes.length % EXTRA_COLORS.length];
    setExtraProbes((prev) => [
      ...prev,
      { id: `extra_i_${compId}`, label, color, kind: 'branchCurrent', target: compId },
    ]);
  };

  const handleApplyPreset = (presetId: string) => {
    const preset = baseSpec.presets.find((p) => p.id === presetId);
    if (!preset) return;
    setOverrides(preset.overrides);
    setActivePresetId(presetId);
  };

  const handleChangeParam = (compId: string, param: string, value: number | boolean) => {
    setActivePresetId(null);
    setOverrides((prev) => ({
      ...prev,
      [compId]: {
        ...(prev[compId] ?? {}),
        [param]: value,
      },
    }));
  };

  const handleSelectEvent = (idx: number) => {
    const ev = baseSpec.events[idx];
    if (!ev) return;
    const dur = trace.times[maxFrame] || 1;
    const targetFrame = Math.max(0, Math.min(maxFrame, Math.round((ev.t / dur) * maxFrame)));
    setPlaying(false);
    setFrame(targetFrame);
  };

  const wsClass = [
    'workspace',
    !sidebarOpen ? 'sidebar-closed' : '',
    !inspectorOpen ? 'inspector-closed' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const focusComponentId =
    activeEventIdx >= 0 ? baseSpec.events[activeEventIdx]?.focusComponentId ?? null : null;

  const showBackdrop = isCompact && (sidebarOpen || inspectorOpen);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <button
            className={`icon-btn ${sidebarOpen ? 'active' : ''}`}
            title="Toggle library"
            aria-label="Toggle library"
            onClick={toggleSidebar}
          >
            <PanelLeft size={14} />
          </button>
          <div className="brand">
            <div className="brand-mark">
              <Zap size={15} strokeWidth={2.5} />
            </div>
            <span>Circuit Lab</span>
          </div>
          <div className="circuit-title-bar">
            <h1>{baseSpec.title}</h1>
            <span className="solve-pill mono">
              Solved in {trace.solveMs.toFixed(1)} ms
            </span>
          </div>
        </div>

        <div className="topbar-right">
          <button
            className={`icon-btn ${stageLayout === 'split' ? 'active' : ''}`}
            title={
              stageLayout === 'split'
                ? 'Switch to stacked layout (Circuit above Scope)'
                : 'Switch to side-by-side layout (Circuit beside Scope)'
            }
            aria-label="Toggle split or stacked layout"
            onClick={toggleStageLayout}
          >
            {stageLayout === 'split' ? <Rows2 size={13} /> : <Columns2 size={13} />}
            <span>{stageLayout === 'split' ? 'Stacked' : 'Split'}</span>
          </button>
          <button
            className="icon-btn"
            title="Toggle conventional vs electron flow direction"
            aria-label="Toggle flow convention"
            onClick={() =>
              setFlowMode((m) => (m === 'conventional' ? 'electron' : 'conventional'))
            }
          >
            <ArrowRightLeft size={13} />
            <span>{flowMode === 'conventional' ? 'Conventional' : 'Electrons'}</span>
          </button>
          <button
            className={`icon-btn ${showVoltages ? 'active' : ''}`}
            title="Toggle node voltage pills"
            aria-label="Toggle voltage labels"
            onClick={() => setShowVoltages((v) => !v)}
          >
            {showVoltages ? <Eye size={13} /> : <EyeOff size={13} />}
            <span>Labels</span>
          </button>
          <button
            className="icon-btn"
            title="Switch Dark Lab / Light Paper theme"
            aria-label="Toggle theme"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          >
            {theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
          </button>
          <button
            className={`icon-btn ${inspectorOpen ? 'active' : ''}`}
            title="Toggle inspector"
            aria-label="Toggle inspector"
            onClick={toggleInspector}
          >
            <PanelRight size={14} />
          </button>
        </div>
      </header>

      <div className={wsClass}>
        {showBackdrop && (
          <div
            className="drawer-backdrop"
            aria-label="Close panel"
            onClick={closeDrawers}
          />
        )}

        {sidebarOpen && (
          <LibrarySidebar
            circuits={CIRCUIT_LIBRARY}
            selectedId={baseSpec.id}
            onSelect={selectCircuit}
          />
        )}

        <main className={`stage stage-${stageLayout}`}>
          <CircuitCanvas
            spec={effectiveSpec}
            trace={trace}
            frame={frame}
            theme={theme}
            flowMode={flowMode}
            showVoltages={showVoltages}
            focusComponentId={focusComponentId}
            onProbeNode={handleProbeNode}
            onProbeComponent={handleProbeComponent}
          />

          <TimelineBar
            spec={baseSpec}
            times={trace.times}
            frame={frame}
            playing={playing}
            loop={loop}
            speed={speed}
            onTogglePlay={() => setPlaying((p) => !p)}
            onSeekFrame={(f) => {
              setPlaying(false);
              setFrame(f);
            }}
            onToggleLoop={() => setLoop((l) => !l)}
            onChangeSpeed={setSpeed}
            activeEventIdx={activeEventIdx}
            onSelectEvent={handleSelectEvent}
          />

          <Oscilloscope
            spec={baseSpec}
            trace={trace}
            probes={allProbes}
            hiddenProbeIds={hiddenProbeIds}
            onToggleProbe={handleToggleProbe}
            frame={frame}
            onSeekFrame={(f) => {
              setPlaying(false);
              setFrame(f);
            }}
            theme={theme}
          />
        </main>

        {inspectorOpen && (
          <InspectorPanel
            baseSpec={baseSpec}
            effectiveSpec={effectiveSpec}
            overrides={overrides}
            activePresetId={activePresetId}
            activeEventIdx={activeEventIdx}
            onApplyPreset={handleApplyPreset}
            onChangeParam={handleChangeParam}
            onReset={() => {
              setOverrides({});
              setActivePresetId(baseSpec.presets[0]?.id ?? null);
            }}
            onSelectEvent={handleSelectEvent}
          />
        )}
      </div>
    </div>
  );
};
