import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { CircuitSpec } from '../schema/circuit';
import { getComponentWorldPins } from '../engine/pinGeometry';

interface Props {
  circuits: CircuitSpec[];
  selectedId: string;
  onSelect: (id: string) => void;
}

const MiniThumb: React.FC<{ spec: CircuitSpec }> = ({ spec }) => {
  const { vb, lines, dots } = useMemo(() => {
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
    const lns: Array<[number, number, number, number]> = [];
    for (const w of spec.wires) {
      for (let i = 0; i < w.points.length - 1; i++) {
        const [x1, y1] = w.points[i];
        const [x2, y2] = w.points[i + 1];
        lns.push([x1, y1, x2, y2]);
        expand(x1, y1);
        expand(x2, y2);
      }
    }
    const dts: Array<[number, number]> = [];
    for (const c of spec.components) {
      expand(c.grid.x, c.grid.y);
      if (c.type !== 'ground') dts.push([c.grid.x, c.grid.y]);
      for (const p of getComponentWorldPins(c)) expand(p.x, p.y);
    }
    if (!Number.isFinite(minX)) {
      return { vb: '0 0 10 5', lines: lns, dots: dts };
    }
    const pad = 1.2;
    return {
      vb: `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`,
      lines: lns,
      dots: dts,
    };
  }, [spec]);

  return (
    <svg className="mini-thumb" viewBox={vb} preserveAspectRatio="xMidYMid meet">
      {lines.map(([x1, y1, x2, y2], i) => (
        <line
          key={i}
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke="#10b981"
          strokeWidth={0.22}
          strokeLinecap="round"
          opacity={0.75}
        />
      ))}
      {dots.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={0.34} fill="#38bdf8" opacity={0.9} />
      ))}
    </svg>
  );
};

export const LibrarySidebar: React.FC<Props> = ({ circuits, selectedId, onSelect }) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>('All');

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const c of circuits) set.add(c.category);
    return ['All', ...Array.from(set)];
  }, [circuits]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return circuits.filter((c) => {
      if (category !== 'All' && c.category !== category) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q)) ||
        c.source.book.toLowerCase().includes(q)
      );
    });
  }, [circuits, query, category]);

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <div className="search-box">
          <Search size={13} />
          <input
            type="text"
            placeholder="Search library…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="chip-row">
          {categories.map((cat) => (
            <button
              key={cat}
              className={`chip ${category === cat ? 'active' : ''}`}
              onClick={() => setCategory(cat)}
            >
              {cat === 'Passive & Transients'
                ? 'Passive'
                : cat === 'Switching Converters'
                ? 'SMPS'
                : cat}
            </button>
          ))}
        </div>
      </div>

      <div className="library-list">
        {filtered.map((c) => (
          <button
            key={c.id}
            className={`circuit-card ${c.id === selectedId ? 'active' : ''}`}
            onClick={() => onSelect(c.id)}
          >
            <div className="circuit-card-top">
              <span className="circuit-card-title">{c.title}</span>
              <span className={`diff-badge ${c.difficulty.toLowerCase()}`}>
                {c.difficulty[0]}
              </span>
            </div>
            <MiniThumb spec={c} />
            <div className="circuit-card-meta">
              <span>{c.category}</span>
              <span>{c.components.length - 1} parts</span>
            </div>
          </button>
        ))}
        {filtered.length === 0 && (
          <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: 14, textAlign: 'center' }}>
            No matching circuits.
          </div>
        )}
      </div>
    </aside>
  );
};
