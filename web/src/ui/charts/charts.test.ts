import { describe, expect, it } from 'bun:test';
import { heatLayout, linePlot, type HeatTile } from './plot';

const pts = [
  { day: '2026-01-01', value: 10 },
  { day: '2026-01-11', value: 20 },
  { day: '2026-01-21', value: 15 },
];

describe('charts', () => {
  it('scales days by time and values into 5..95', () => {
    const p = linePlot([{ key: 'a', color: '', points: pts }]);
    expect(p.days).toEqual(['2026-01-01', '2026-01-11', '2026-01-21']);
    expect([p.x('2026-01-01'), p.x('2026-01-11'), p.x('2026-01-21')]).toEqual([0, 50, 100]);
    expect([p.y(10), p.y(20)]).toEqual([95, 5]);
  });

  it('puts equal percentage moves at equal heights on log', () => {
    const p = linePlot(
      [
        {
          key: 'a',
          color: '',
          points: [
            { day: '2026-01-01', value: 10 },
            { day: '2026-01-02', value: 100 },
            { day: '2026-01-03', value: 1000 },
          ],
        },
      ],
      undefined,
      true,
    );
    expect(p.y(10)).toBe(95);
    expect(p.y(100)).toBeCloseTo(50, 9);
    expect(p.y(1000)).toBeCloseTo(5, 9);
    expect([p.lo, p.hi]).toEqual([10, 1000]);
  });

  it('stays linear on log when a value is not positive', () => {
    const p = linePlot(
      [
        {
          key: 'a',
          color: '',
          points: [
            { day: '2026-01-01', value: 0 },
            { day: '2026-01-02', value: 10 },
            { day: '2026-01-03', value: 20 },
          ],
        },
      ],
      undefined,
      true,
    );
    expect(p.y(10)).toBe(50);
  });

  it('lays heat tiles out 2px apart and flush with the box, biggest first, leaving out unsized ones', () => {
    const tile = (key: string, value: number): HeatTile => ({
      key,
      value,
      symbol: key,
      pct: '+1,00%',
      step: 1,
      title: key,
    });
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
