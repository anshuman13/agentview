import { describe, expect, it } from 'bun:test';
import { buildHelpers, burnRate, helperAdvice, helperCount, parseBuild, parsePause, TEST_RULE, untilAt } from './build';
import { limitLabel } from '../workspace/providers';

describe('parseBuild', () => {
  it('reads auto, until and a request or spec path', () => {
    expect(parseBuild('/build add dark mode')).toEqual({
      auto: false,
      until: null,
      spec: null,
      request: 'add dark mode',
    });
    expect(parseBuild('/build auto until 6:00 fix bugs')).toEqual({
      auto: true,
      until: '06:00',
      spec: null,
      request: 'fix bugs',
    });
    expect(parseBuild('/build until 9:00')).toEqual({ auto: false, until: '09:00', spec: null, request: '' });
    const more = { until: '09:00', more: true };
    expect(parseBuild('/build until 9:00 find more work')).toMatchObject({ ...more, request: '' });
    expect(parseBuild('/build until 9:00 and find more work: fix bugs')).toMatchObject({
      ...more,
      request: 'fix bugs',
    });
    expect(parseBuild('/build until 07:00 find more work .mekk/specs/x.md')).toMatchObject({
      auto: false,
      until: '07:00',
      more: true,
      spec: '.mekk/specs/x.md',
      request: '',
    });
    expect(parseBuild('/build until 9:00 find more work. Fix bugs')).toMatchObject({ ...more, request: 'Fix bugs' });
    expect(parseBuild('/build until 9:00 find more workers')).toEqual({
      auto: false,
      until: '09:00',
      spec: null,
      request: 'find more workers',
    });
    expect(parseBuild('/build until 21:30 .claude/specs/scan.md')).toEqual({
      auto: false,
      until: '21:30',
      spec: '.claude/specs/scan.md',
      request: '',
    });
    expect(parseBuild('/build helpers 3')).toEqual({
      auto: false,
      until: null,
      helpers: 3,
      spec: null,
      request: '',
    });
    expect(parseBuild('/build helpers 0 until 9:00 fix bugs')).toMatchObject({ helpers: 0, until: '09:00' });
    expect(parseBuild('/build helpers 9 fix bugs')).toMatchObject({ request: 'fix bugs', helpers: 9 });
    expect(parseBuild('/build')).toBe('usage');
    expect(parseBuild('/builder x')).toBeNull();
    expect(parseBuild('build it')).toBeNull();
  });
});

describe('untilAt', () => {
  it('is today when the time is still ahead, else tomorrow', () => {
    const now = new Date(2026, 10, 25, 20, 0).getTime();
    expect(untilAt('21:00', now)).toBe(new Date(2026, 10, 25, 21, 0).getTime());
    expect(untilAt('06:00', now)).toBe(new Date(2026, 10, 26, 6, 0).getTime());
  });
});

describe('burnRate', () => {
  const m = 60_000;
  it('is points per minute since the last reset', () => {
    expect(burnRate([{ at: 0, fiveHour: 10 }, { at: 5 * m }, { at: 10 * m, fiveHour: 20 }])).toBe(1);
    expect(
      burnRate([
        { at: 0, fiveHour: 90 },
        { at: 5 * m, fiveHour: 2 },
        { at: 10 * m, fiveHour: 7 },
      ]),
    ).toBe(1);
  });

  it('is null for samples spanning under 2 minutes', () => {
    expect(burnRate([])).toBeNull();
    expect(
      burnRate([
        { at: 0, fiveHour: 10 },
        { at: m, fiveHour: 12 },
      ]),
    ).toBeNull();
  });
});

describe('helperAdvice', () => {
  const now = Date.parse('2026-11-27T21:38:00');
  const at = (mins: number) => now + mins * 60_000;

  it('allows 2 more with an hour left, 30% left and a light measured burn', () => {
    expect(helperAdvice({ pct: 70, resetsAt: at(60), rate: 0.1, weekPct: 30, agents: 1 }, now).helpers).toBe(2);
  });

  it('allows none early in the window at 1 pt/min across 4 agents, the 27 Nov evening', () => {
    expect(helperAdvice({ pct: 8, resetsAt: at(292), rate: 1, weekPct: 37, agents: 4 }, now).helpers).toBe(0);
  });

  it('counts helpers already running against the total', () => {
    const one = helperAdvice({ pct: 20, resetsAt: at(30), rate: 0.3, weekPct: 20, agents: 1 }, now).helpers;
    const three = helperAdvice({ pct: 20, resetsAt: at(30), rate: 0.9, weekPct: 20, agents: 3 }, now).helpers;
    expect([one, three]).toEqual([3, 1]);
  });

  it('names whose limits the advice is from', () => {
    const codex = helperAdvice(
      { pct: 20, resetsAt: at(30), rate: 0.3, weekPct: 20, agents: 1, label: limitLabel('codex', 'main') },
      now,
    ).why;
    const claude = helperAdvice(
      { pct: 20, resetsAt: null, rate: 0.3, weekPct: 20, agents: 1, label: limitLabel('claude', 'alt') },
      now,
    ).why;
    expect([codex, claude]).toEqual([
      'Codex 5-hour 20%, 30 min to reset, 0.30 pts/min per agent',
      'no Claude Account 2 5-hour reset known',
    ]);
  });
});

describe('helperCount', () => {
  it('starts the most helpers that keep the projection at the reset under target', () => {
    expect(helperCount({ pct: 20, mins: 30, perAgent: 0.3, weekPct: 20 })).toBe(3);
    expect(helperCount({ pct: 20, mins: 60, perAgent: 0.3, weekPct: 20 })).toBe(2);
  });

  it('starts none for the measured case of 65% with 25 minutes left at 3.5 pts/min across 6 agents', () => {
    expect(helperCount({ pct: 65, mins: 25, perAgent: 3.5 / 6, weekPct: 30 })).toBe(0);
  });

  it('starts none at the weekly cap or without a reset time', () => {
    expect(helperCount({ pct: 10, mins: 60, perAgent: 0.1, weekPct: 95 })).toBe(0);
    expect(helperCount({ pct: 10, mins: null, perAgent: 0.1, weekPct: 20 })).toBe(0);
  });

  it('tries 1 helper at the default rate without samples', () => {
    expect(helperCount({ pct: 50, mins: 10, perAgent: null, weekPct: 20 })).toBe(1);
    expect(helperCount({ pct: 50, mins: 30, perAgent: null, weekPct: 20 })).toBe(0);
  });
});

describe('buildHelpers', () => {
  const now = new Date(2026, 10, 27, 12, 0).getTime();
  const usage = { pct: 20, resetsAt: now + 30 * 60_000, perAgent: 0.3, weekPct: 20 };

  it('allows 1 helper unless you set a number', () => {
    expect(buildHelpers(usage, now)).toBe(1);
    expect(buildHelpers({ ...usage, helpers: 3 }, now)).toBe(3);
    expect(buildHelpers({ ...usage, helpers: 0 }, now)).toBe(0);
  });

  it('uses your number over the projection, but none near the limits', () => {
    expect(buildHelpers({ ...usage, pct: 65, perAgent: 2, helpers: 3 }, now)).toBe(3);
    expect(buildHelpers({ ...usage, pct: 90, helpers: 3 }, now)).toBe(0);
    expect(buildHelpers({ ...usage, weekPct: 95, helpers: 3 }, now)).toBe(0);
  });
});

it('has the test rule of AGENTS.md in the same words', async () => {
  const agents = await Bun.file(new URL('../../AGENTS.md', import.meta.url)).text();
  expect(TEST_RULE).toContain('`bun run verify`');
  expect(agents.replace(/\s+/g, ' ')).toContain(TEST_RULE);
});

describe('a typed request to pause', () => {
  for (const text of [
    'pause',
    'Pause.',
    'stop',
    'Stop it!',
    'please pause the build',
    'Can you pause the build for now?',
    'ok, pause here please',
    'stop the build',
  ])
    it(`pauses now: ${text}`, () => expect(parsePause(text)).toEqual({ after: false, more: false }));

  for (const text of [
    'pause after this task',
    'Pause the build when this task is done.',
    'stop after the current task',
  ])
    it(`pauses after the task: ${text}`, () => expect(parsePause(text)).toEqual({ after: true, more: false }));

  for (const text of [
    'Pause. The colours are wrong',
    'pause the build, I want to look first',
    'Pause it, the list looks odd',
    'stop the build, I want to look first',
    'pause\nWhat did you change?',
  ])
    it(`pauses and has more to say: ${text}`, () => expect(parsePause(text)).toEqual({ after: false, more: true }));

  for (const text of [
    'the pause button is too small',
    'Pause button is too small',
    'Pause, Resume and Stop need icons',
    'Pause the music when a call starts',
    'pause the build when a test fails',
    "don't pause",
    'do not stop the build',
    'why did you pause?',
    'Should the build pause here?',
    'stop the server',
    'Stop. Use the other file',
    'stop it, wrong file',
    'pause: the label is wrong',
    'Add a page. Pause the build',
    '/pause',
    '',
  ])
    it(`does not pause: ${text || '(empty)'}`, () => expect(parsePause(text)).toBeNull());
});
