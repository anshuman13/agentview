import { describe, expect, it } from 'bun:test';
import { TEST_RULE, type RetryWhy } from '../../../../../shared/build/build.js';
import { openTasks } from '../../../../../shared/build/taskPart.js';
import { limitLabel } from '../../../../../shared/workspace/providers.js';
import { nextStep, retryNote, taskBrief } from './briefs.js';

describe('nextStep', () => {
  const base = {
    pausing: false,
    asked: false,
    failed: false,
    auto: false,
    open: 2,
    until: null,
    more: false,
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
    expect(nextStep({ ...base, open: 0, until: 5000, more: true }).kind).toBe('more');
    expect(nextStep({ ...base, open: 0, until: 5000 }).kind).toBe('recap');
    expect(nextStep({ ...base, open: 0, until: 5000, more: true, idle: 2 }).kind).toBe('recap');
    expect(nextStep({ ...base, until: 500 })).toEqual({ kind: 'recap', why: expect.stringContaining('reached') });
    expect(nextStep({ ...base, open: 0 })).toEqual({ kind: 'recap', why: 'all tasks done' });
  });
  it('recaps at the weekly cap', () => expect(nextStep({ ...base, weekPct: 95 }).kind).toBe('recap'));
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

  it('says how to test', () => expect(taskBrief('x.md', 1, 4, true)).toContain(TEST_RULE));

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
    restart: 'Mekk restarted',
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
