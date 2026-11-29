import { describe, expect, it } from 'bun:test';
import { heatLayout, linePlot, nearestDay, spreadLabels, tileLabel, valueOn, type HeatTile } from './charts';

const pts = [{ day: '2026-01-01', value: 10 }, { day: '2026-01-11', value: 20 }, { day: '2026-01-21', value: 15 }];

describe('charts', () => {
  it('scales days by time and values into 5..95', () => {
    const p = linePlot([{ key: 'a', color: '', points: pts }]);
    expect(p.days).toEqual(['2026-01-01', '2026-01-11', '2026-01-21']);
    expect([p.x('2026-01-01'), p.x('2026-01-11'), p.x('2026-01-21')]).toEqual([0, 50, 100]);
    expect([p.y(10), p.y(20)]).toEqual([95, 5]);
  });

  it('includes the baseline in the value range', () => {
    const p = linePlot([{ key: 'a', color: '', points: pts }], 0);
    expect(p.lo).toBe(0);
  });

  it('reads the value on or before a day', () => {
    expect(valueOn(pts, '2025-12-31')).toBeNull();
    expect(valueOn(pts, '2026-01-15')).toBe(20);
  });

  it('spreads end labels apart within the plot, in input order', () => {
    expect(spreadLabels([60, 55, 58], 13, 100)).toEqual([81, 55, 68]);
    expect(spreadLabels([98, 95], 13, 100)).toEqual([100, 87]);
    expect(spreadLabels([10, 50], 13, 100)).toEqual([10, 50]);
  });

  it('picks the nearest day to a plot fraction', () => {
    expect(nearestDay(['2026-01-01', '2026-01-11', '2026-01-21'], 0.4)).toBe('2026-01-11');
    expect(nearestDay([], 0.5)).toBeNull();
  });

  it('labels a tile by its size and never cuts the text', () => {
    expect(tileLabel(60, 40, 'AAPL', '+1,20%')).toBe('full');
    expect(tileLabel(60, 30, 'AAPL', '+1,20%')).toBe('symbol');
    expect(tileLabel(40, 20, 'AAPL', '+1,20%')).toBe('symbol');
    expect(tileLabel(31, 40, 'V', '+1,20%')).toBe('none');
    expect(tileLabel(40, 40, '600519', '+1,20%')).toBe('none');
  });

  it('lays heat tiles out 2px apart and flush with the box, biggest first, leaving out unsized ones', () => {
    const tile = (key: string, value: number): HeatTile => ({ key, value, symbol: key, pct: '+1,00%', step: 1, title: key });
    const rects = heatLayout([tile('B', 1), tile('A', 3), tile('C', 0)], 400, 200);
    expect(rects.map((r) => r.key)).toEqual(['A', 'B']);
    const [a, b] = rects;
    expect([a.x, a.y, a.h]).toEqual([0, 0, 200]);
    expect(b.x - (a.x + a.w)).toBeCloseTo(2);
    expect(b.x + b.w).toBeCloseTo(400);
    expect(a.w / b.w).toBeCloseTo(3, 1);
    expect(a.label).toBe('full');
  });
});
