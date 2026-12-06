import { useEffect, useRef, useState } from 'react';
import { Pressable } from '../Button';
import { cssVars } from '../Layout';
import { Tooltip } from '../overlays/Tooltip';
import { heatLayout, heatVar, type HeatTile } from './plot';

export function Treemap({ tiles, label, onOpen }: { tiles: HeatTile[]; label: string; onOpen: (key: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const height = Math.round(Math.max(260, Math.min(440, width * 0.55)));
  return (
    <div
      ref={box}
      className="chart-treemap"
      style={cssVars({ '--ch-h': `${height}px` })}
      role="group"
      aria-label={label}
    >
      {width > 0 &&
        heatLayout(tiles, width, height).map((r) => (
          <Tooltip key={r.key} text={r.tile.title}>
            <Pressable
              type="button"
              className="chart-tile"
              aria-label={r.tile.title}
              onClick={() => onOpen(r.key)}
              style={cssVars({
                '--ch-x': `${r.x}px`,
                '--ch-y': `${r.y}px`,
                '--ch-w': `${r.w}px`,
                '--ch-h': `${r.h}px`,
                '--ch-c': heatVar(r.tile.step),
              })}
            >
              {r.label !== 'none' && <span className="chart-tile-sym">{r.tile.symbol}</span>}
              {r.label === 'full' && <span className="chart-tile-pct">{r.tile.pct}</span>}
            </Pressable>
          </Tooltip>
        ))}
    </div>
  );
}

const TICKS = [
  { at: 1, text: '-2%' },
  { at: 2, text: '-1%' },
  { at: 3.5, text: '0' },
  { at: 5, text: '+1%' },
  { at: 6, text: '+2%' },
];

export function HeatLegend() {
  return (
    <div className="chart-heat-legend" role="img" aria-label="Day change colours: -2% to +2%">
      <span className="chart-heat-steps" aria-hidden="true">
        {[-3, -2, -1, 0, 1, 2, 3].map((s) => (
          <span key={s} style={cssVars({ '--ch-c': heatVar(s) })} />
        ))}
      </span>
      <span className="chart-heat-ticks chart-num" aria-hidden="true">
        {TICKS.map((l) => (
          <span key={l.text} style={cssVars({ '--ch-x': `${(l.at / 7) * 100}%` })}>
            {l.text}
          </span>
        ))}
      </span>
    </div>
  );
}
