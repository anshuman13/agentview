import { describe, expect, it } from 'bun:test';
import { openTasks } from './taskPart.js';
import {
  buildHelpers,
  burnRate,
  helperAdvice,
  helperCount,
  nextStep,
  parseBuild,
  parsePause,
  retryNote,
  TEST_RULE,
  taskBrief,
  untilAt,
  type RetryWhy,
} from './build';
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
    expect(parseBuild('/build helpers 9 fix bugs')).toMatchObject({ request: 'helpers 9 fix bugs' });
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

describe('nextStep', () => {
  const base = {
    pausing: false,
    asked: false,
    failed: false,
    auto: false,
    open: 2,
    until: null,
    idle: 0,
    weekPct: 10,
    now: 1000,
  };
  it('takes the next task while tasks are open', () => expect(nextStep(base).kind).toBe('task'));
  it('pauses for you on a blocked task unless auto', () => {
    expect(nextStep({ ...base, asked: true })).toEqual({ kind: 'pause', why: 'Needs you: a task is blocked' });
    expect(nextStep({ ...base, asked: true, auto: true }).kind).toBe('task');
  });
  it('pauses when you asked, before anything else', () =>
    expect(nextStep({ ...base, pausing: true, asked: true })).toMatchObject({ why: 'Paused by you' }));
  it('finds more work until the stop time, then recaps', () => {
    expect(nextStep({ ...base, open: 0, until: 5000 }).kind).toBe('more');
    expect(nextStep({ ...base, open: 0, until: 5000, idle: 2 }).kind).toBe('recap');
    expect(nextStep({ ...base, until: 500 })).toEqual({ kind: 'recap', why: expect.stringContaining('reached') });
    expect(nextStep({ ...base, open: 0 })).toEqual({ kind: 'recap', why: 'all tasks done' });
  });
  it('recaps at the weekly cap', () => expect(nextStep({ ...base, weekPct: 100 }).kind).toBe('recap'));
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
    expect(helperCount({ pct: 10, mins: 60, perAgent: 0.1, weekPct: 100 })).toBe(0);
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
    expect(buildHelpers({ ...usage, weekPct: 100, helpers: 3 }, now)).toBe(0);
  });
});

describe('taskBrief', () => {
  const now = new Date(2026, 10, 27, 12, 0).getTime();
  const at = (h: number, min: number) => new Date(2026, 10, 27, h, min).getTime();

  it('gives the numbers and offers helpers in worktrees while there is room', () => {
    const brief = taskBrief(
      '.claude/specs/x.md',
      1,
      4,
      true,
      { pct: 20, resetsAt: at(12, 30), perAgent: 0.3, weekPct: 20 },
      now,
    );
    expect(brief).toStartWith('Build run, task 1 of 4. Read .claude/specs/x.md');
    expect(brief).toContain(
      '5-hour usage 20%, resets 12:30 (30 min), about 0.3 pts/min per agent, weekly 20%: keep up to 1 helper running.',
    );
    expect(brief).toContain('isolation "worktree"');
    expect(brief).toContain('" (in progress: build, round 2, 2 of 9 failed)"');
  });

  it('says how to test in the words of AGENTS.md', async () => {
    const agents = await Bun.file(new URL('../../AGENTS.md', import.meta.url)).text();
    expect(TEST_RULE).toContain('`bun run verify`');
    expect(taskBrief('x.md', 1, 4, true)).toContain(TEST_RULE);
    expect(agents.replace(/\s+/g, ' ')).toContain(TEST_RULE);
  });

  describe('sharing out', () => {
    const usage = { pct: 20, resetsAt: at(12, 30), perAgent: 0.3, weekPct: 20 };
    const brief = (helpers: number | undefined, files: string[], pct = 20) => {
      const open = openTasks(files.map((f) => `- [ ] Do\n  Files: \`${f}\`\n`).join(''));
      return taskBrief('x.md', 1, 4, true, { ...usage, pct, helpers }, now, undefined, { parts: '/p', place: 1, open });
    };

    it('uses the set number without asking, and hands out every task', () => {
      const b = brief(2, ['a.ts', 'a.ts', 'b.ts', 'c.ts']);
      expect(b).toContain('keep up to 2 helpers running. This number is settled, so do not ask /api/helpers.');
      expect(b).toContain('Start now: task 1, task 3. Never at the same time, for a shared file: 1 and 2 (a.ts).');
      expect(b).toContain('build none yourself');
      expect(b).not.toContain('Do your own task');
    });

    it('builds its own task beside 1 helper', () => {
      const b = brief(undefined, ['a.ts', 'a.ts', 'b.ts', 'c.ts']);
      expect(b).toContain('Do only this task');
      expect(b).toContain('Start now: task 3.');
    });

    it('works alone when no task can run beside its own, or near the limit', () => {
      for (const b of [brief(3, ['a.ts', 'a.ts']), brief(3, ['a.ts']), brief(3, ['a.ts', 'b.ts'], 90)]) {
        expect(b).toContain('work alone');
        expect(b).toContain('Do only this task');
      }
    });
  });

  it('works alone when the projection is over target and says nothing without usage', () => {
    expect(
      taskBrief(
        '.claude/specs/x.md',
        1,
        4,
        true,
        { pct: 65, resetsAt: at(12, 25), perAgent: 3.5 / 6, weekPct: 30 },
        now,
      ),
    ).toContain('5-hour usage 65%, resets 12:25 (25 min), about 0.6 pts/min per agent, weekly 30%: work alone');
    expect(taskBrief('.claude/specs/x.md', 1, 4, true)).not.toContain('5-hour');
    expect(taskBrief('.claude/specs/x.md', 1, 4, true)).not.toContain('last try');
  });

  it('names the provider of a Codex round and the account of a Claude one', () => {
    const u = { pct: 20, resetsAt: at(12, 30), perAgent: null, weekPct: null, solo: true };
    expect(taskBrief('.claude/specs/x.md', 1, 4, true, { ...u, label: limitLabel('codex', 'main') }, now)).toContain(
      ' Codex 5-hour usage 20%, resets 12:30 (30 min), no helper agents in build tasks:',
    );
    expect(taskBrief('.claude/specs/x.md', 1, 4, true, { ...u, label: limitLabel('claude', 'main') }, now)).toContain(
      ' Claude Account 1 5-hour usage 20%',
    );
  });
});

describe('retry brief', () => {
  const said: Record<RetryWhy, string> = {
    failed: 'ended in an error',
    limit: 'stopped at the usage limit',
    restart: 'AgentView restarted',
    stall: 'no activity for 8 minutes',
    exit: 'The agent process ended',
    unfinished: 'without its box ticked',
    stopped: 'The user stopped the last try',
  };
  for (const [why, words] of Object.entries(said) as [RetryWhy, string][])
    it(`says why: ${why}`, () => {
      const brief = taskBrief('x.md', 1, 4, true, null, Date.now(), why);
      expect(brief).toContain(words);
      expect(brief).toContain('do not discard what you did not make. Read x.md');
      for (const other of Object.values(said)) if (other !== words) expect(retryNote(why)).not.toContain(other);
    });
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
