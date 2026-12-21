import { describe, expect, it } from 'bun:test';
import {
  afterNextMeeting,
  atRisk,
  estimateMin,
  nextFreeSlot,
  packDay,
  planToday,
  suggestEstimate,
  takeEstimate,
  workGaps,
} from './plan';

const at = (h: number, m = 0) => new Date(2026, 9, 30, h, m).getTime();

describe('estimateMin', () => {
  it('reads minutes, hours and both', () => {
    expect(estimateMin('Write doc ~30m')).toBe(30);
    expect(estimateMin('Review ~1h')).toBe(60);
    expect(estimateMin('Plan ~1h30m')).toBe(90);
    expect(estimateMin('Plan ~1h 30m')).toBe(90);
    expect(estimateMin('Write ~30 min')).toBe(30);
    expect(estimateMin('Plan ~45 mins')).toBe(45);
    expect(estimateMin('Plan ~1h30')).toBe(90);
  });
});

describe('suggestEstimate', () => {
  it('averages actual minutes of 2 or more similar done tasks', () => {
    const done = (title: string, spent: number | null) => ({ title, status: 'done', spent });
    const past = [
      done('Write weekly report', 40),
      done('Write the weekly report ~30m', 20),
      done('Weekly report', null),
      done('Fix login bug', 90),
      { title: 'Write weekly report', status: 'open', spent: 60 },
    ];
    expect(suggestEstimate('Write weekly report', past)).toBe(30);
    expect(suggestEstimate('Fix login bug', past)).toBeNull();
    expect(suggestEstimate('Plan trip', past)).toBeNull();
  });
});

describe('workGaps', () => {
  it('counts a running meeting only from now and clips to work hours', () => {
    const busy: [number, number][] = [
      [at(9), at(11)],
      [at(10, 30), at(12)],
      [at(14), at(18)],
    ];
    expect(workGaps(busy, at(11), 8, 17)).toEqual([[at(12), at(14)]]);
  });
});

describe('packDay', () => {
  it('packs by due time then list order, skips gaps too short and leaves out what does not fit', () => {
    const tasks = [
      { title: 'Read notes', due: null },
      { title: 'Write doc ~1h', due: at(15) },
      { title: 'Reply to Mira ~45m', due: at(11) },
      { title: 'Huge job ~3h', due: at(16) },
    ];
    const out = packDay(tasks, [
      [at(9, 2), at(9, 40)],
      [at(10), at(12)],
    ]);
    expect(out.map((p) => [p.task.title, p.span])).toEqual([
      ['Reply to Mira ~45m', [at(10), at(10, 45)]],
      ['Write doc ~1h', [at(10, 45), at(11, 45)]],
      ['Read notes', [at(9, 5), at(9, 35)]],
    ]);
  });
});

describe('planToday', () => {
  it('leaves timed tasks where they are and keeps their span busy', () => {
    const tasks = [
      { title: 'Call ~1h', due: at(9), timed: true },
      { title: 'Review', due: at(10, 30), timed: true },
      { title: 'Write doc ~30m', due: null },
    ];
    const out = planToday(tasks, [], at(8, 30));
    expect(out.map((p) => [p.task.title, p.span])).toEqual([['Write doc ~30m', [at(8, 30), at(9)]]]);
    expect(
      planToday([...tasks, { title: 'Long ~2h', due: null }], [], at(8, 30)).map((p) => [p.task.title, p.span]),
    ).toEqual([
      ['Write doc ~30m', [at(8, 30), at(9)]],
      ['Long ~2h', [at(11), at(13)]],
    ]);
  });
});

describe('atRisk', () => {
  const mon = (d: number, h: number, m = 0) => new Date(2026, 10, 2 + d, h, m).getTime();
  it('flags tasks whose summed estimates exceed the free time before their due time', () => {
    const busy: [number, number][] = [
      [mon(0, 8), mon(0, 16)],
      [mon(1, 8), mon(1, 17)],
    ];
    const tasks = [
      { title: 'Slides ~1h', due: mon(0, 17) },
      { title: 'Budget ~30m', due: mon(1, 12) },
      { title: 'Late one', due: mon(-3, 9) },
      { title: 'Plan ~2h', due: mon(2, 10) },
      { title: 'Next week ~8h', due: mon(7, 9) },
    ];
    expect(atRisk(tasks, busy, mon(0, 7)).map((r) => [r.task.title, r.short])).toEqual([
      ['Late one', 30],
      ['Budget ~30m', 60],
      ['Plan ~2h', 60],
    ]);
  });
  it('is empty on the weekend', () => {
    expect(atRisk([{ title: 'Slides', due: mon(5, 9) }], [], mon(5, 8))).toEqual([]);
  });
});

describe('takeEstimate', () => {
  const take = (t: string) => {
    const r = takeEstimate(t);
    return [r.title, r.minutes];
  };
  it('uses only the last token and skips zero', () => {
    expect(take('a 10m b 20m')).toEqual(['a 10m b', 20]);
    expect(take('x 0m')).toEqual(['x 0m', null]);
    expect(take('x 0.2m')).toEqual(['x 0.2m', null]);
  });
});

describe('snooze targets', () => {
  const m = (a: number[], b: number[]): [number, number] => [at(a[0], a[1] ?? 0), at(b[0], b[1] ?? 0)];
  it('ends after the meeting, through back-to-back ones', () => {
    expect(afterNextMeeting([m([14], [15])], at(13, 30))).toBe(at(15));
    expect(afterNextMeeting([m([13], [14]), m([14], [14, 32])], at(13, 30))).toBe(at(14, 35));
  });
  it('clips the slot start to now plus 5 minutes and returns null with no gap', () => {
    expect(nextFreeSlot([], at(12, 1))).toBe(at(12, 10));
    expect(nextFreeSlot([m([8], [17])], at(9))).toBeNull();
    expect(nextFreeSlot([], at(16, 50))).toBeNull();
  });
});
