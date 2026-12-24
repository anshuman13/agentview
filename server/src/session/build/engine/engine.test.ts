import { describe, expect, it } from 'bun:test';
import { newBuild, step } from './engine.js';
import { kindsOf, MIN, Play } from './testPlay.js';
import type { Build, BuildEvent } from './types.js';

describe('a build without trouble', () => {
  it('starts, merges and saves each task, and finishes', () => {
    const p = new Play([['a.ts'], ['b.ts']]);
    p.finish(1);
    p.finish(2);
    expect(p.kinds()).toEqual(['start', 'merge', 'save', 'stop', 'start', 'merge', 'save', 'stop', 'finish']);
    expect(p.b.status).toBe('done');
    expect(p.b.tasks.map((t) => [t.step, t.agent, t.tries[0].result])).toEqual([
      ['done', 'off', 'done'],
      ['done', 'off', 'done'],
    ]);
  });

  it('does not change the state it is given', () => {
    const b = newBuild([{ text: 'x', files: ['a.ts'] }], 1);
    const before = JSON.stringify(b);
    step(b, { kind: 'begin', at: 1 });
    expect(JSON.stringify(b)).toBe(before);
  });

  it('saves a task without commits without a merge', () => {
    const p = new Play([['a.ts']]);
    expect(kindsOf(p.done(1, []))).toEqual(['save']);
  });
});

describe('picking tasks', () => {
  it('runs tasks side by side only when they share no file, and says why one waits', () => {
    const p = new Play([['chat'], ['chat/view.rs'], ['b.ts'], ['c.ts']], 2);
    expect(p.b.tasks.map((t) => t.step)).toEqual(['build', 'open', 'build', 'open']);
    expect(p.whys()).toContain('Task 2 waits: Shares chat/view.rs with task 1');
    p.done(1);
    // Task 1 is not merged yet, so its place and its files are still taken.
    expect(p.b.tasks.map((t) => t.step)).toEqual(['ready', 'open', 'build', 'open']);
    p.finish(1);
    expect(p.b.tasks.map((t) => t.step)).toEqual(['done', 'build', 'build', 'open']);
  });

  it('runs a task that names no files alone', () => {
    const p = new Play([['a.ts'], [], ['b.ts']], 3);
    expect(p.b.tasks.map((t) => t.step)).toEqual(['build', 'open', 'build']);
    p.finish(1);
    p.finish(3);
    expect(p.task(2).step).toBe('build');
  });

  it('merges one task at a time, in the order they were done', () => {
    const p = new Play([['a.ts'], ['b.ts']], 2);
    p.done(2);
    expect(p.done(1)).toEqual([]);
    p.merged(2);
    expect(p.last('merge')?.task).toBe(2);
    p.send({ kind: 'saved', task: 2 });
    expect(p.last('merge')?.task).toBe(1);
  });

  it('starts no more tasks than the usage limits leave room for', () => {
    let b = newBuild(
      [
        { text: '1', files: ['a'] },
        { text: '2', files: ['b'] },
        { text: '3', files: ['c'] },
      ],
      3,
    );
    const starts = (e: BuildEvent) => {
      const out = step(b, e);
      b = out.build;
      return out.commands.filter((c) => c.kind === 'start').length;
    };
    expect(starts({ kind: 'begin', at: 1, room: 1 })).toBe(1);
    expect(starts({ kind: 'time', at: 2, room: 2 })).toBe(1);
    expect(starts({ kind: 'time', at: 3, room: 1 })).toBe(0);
    expect(starts({ kind: 'time', at: 4, room: 5 })).toBe(1);
  });

  it('refuses a second live agent for a task', () => {
    const p = new Play([['a.ts']]);
    const out = p.send({ kind: 'agent_started', task: 1, try: 1, session: 'other' });
    expect(out).toEqual([{ kind: 'stop', task: 1, try: 1, session: 'other' }]);
    expect(p.task().tries).toMatchObject([{ session: 's1.1' }]);
    p.send({ kind: 'agent_ended', task: 1, try: 1, session: 'other', reason: 'stopped', passes: false });
    expect(p.task().agent).toBe('on');
  });
});

// The rows of "When something goes wrong" in the spec, in its order.
describe('when something goes wrong', () => {
  it('a turn that ends while a command or helper runs leaves the task open', () => {
    const p = new Play([['a.ts']]);
    expect(p.turnEnds(true)).toEqual([]);
    expect(p.turnEnds(true)).toEqual([]);
    expect(p.task().step).toBe('build');
  });

  it('a turn that ends with nothing running gets one short line, and the second time the task needs you', () => {
    const p = new Play([['a.ts']]);
    expect(kindsOf(p.turnEnds(false))).toEqual(['say']);
    expect(kindsOf(p.turnEnds(false))).toEqual(['needs_you']);
    expect(p.task().step).toBe('blocked');
    expect(p.briefs()).toBe(1);
  });

  it('a lost connection resumes the same session after 1, 5 and 15 minutes, then the task needs you', () => {
    const p = new Play([['a.ts']]);
    for (const mins of [1, 5, 15]) {
      expect(p.crash()).toEqual([{ kind: 'wait', until: p.at + mins * MIN }]);
      expect(kindsOf(p.send({ kind: 'time' }, mins * MIN - 1))).toEqual(['wait']);
      expect(p.send({ kind: 'time' }, 1)).toMatchObject([{ kind: 'resume', session: 's1.1', why: 'crash' }]);
    }
    expect(kindsOf(p.crash())).toEqual(['needs_you']);
    expect(p.briefs()).toBe(1);
  });

  it('a crash that trying again cannot help needs you at once', () => {
    const p = new Play([['a.ts']]);
    expect(kindsOf(p.crash(1, false))).toEqual(['needs_you']);
  });

  it('the usage limit holds every start until the reset, then resumes the same session', () => {
    const p = new Play([['a.ts'], ['b.ts']]);
    const until = p.at + 60 * MIN;
    expect(p.send({ kind: 'limit', ...p.live(), until })).toEqual([{ kind: 'wait', until: until + MIN }]);
    expect(p.send({ kind: 'time' }, 61 * MIN)).toMatchObject([{ kind: 'resume', session: 's1.1', why: 'limit' }]);
    expect(p.briefs()).toBe(1);
  });

  it('a limit that is close lets a running task go on and starts no new one', () => {
    const p = new Play([['a.ts'], ['b.ts']]);
    p.send({ kind: 'limit', until: p.at + 60 * MIN });
    p.finish(1);
    expect(p.task(2).step).toBe('open');
    p.send({ kind: 'time' }, 61 * MIN);
    expect(p.task(2).step).toBe('build');
  });

  it('a restart resumes the session and asks again for the merge that was cut off', () => {
    const p = new Play([['a.ts'], ['b.ts']], 2);
    p.done(1);
    const out = p.send({ kind: 'restart' });
    expect(out).toMatchObject([
      { kind: 'merge', task: 1 },
      { kind: 'resume', task: 2, session: 's2.1', why: 'restart' },
    ]);
    expect([p.briefs(1), p.briefs(2)]).toEqual([1, 1]);
  });

  it('a restart merges a task again that an older server was still checking', () => {
    const p = new Play([['a.ts']]);
    p.done(1);
    p.b.lane = { task: 1, step: 'check', sent: true };
    expect(p.send({ kind: 'restart' })).toMatchObject([{ kind: 'merge', task: 1 }]);
  });

  it('a restart keeps the wait for a reset', () => {
    const p = new Play([['a.ts']]);
    const until = p.at + 60 * MIN;
    p.send({ kind: 'limit', ...p.live(), until });
    expect(p.send({ kind: 'restart' })).toEqual([{ kind: 'wait', until: until + MIN }]);
  });

  it('no activity stops and resumes the agent once, and the second time the task needs you', () => {
    const p = new Play([['a.ts']]);
    expect(kindsOf(p.send({ kind: 'silence', ...p.live() }))).toEqual(['stop']);
    expect(p.last('resume')).toMatchObject({ session: 's1.1', why: 'stall' });
    p.turnEnds(true);
    expect(kindsOf(p.send({ kind: 'silence', ...p.live() }))).toEqual(['stop', 'needs_you']);
    expect(p.kinds()).toEqual(['start', 'stop', 'resume', 'stop', 'needs_you']);
  });

  it('what you ask for in your chat leaves running tasks alone: add a task, pause after it', () => {
    const p = new Play([['a.ts']]);
    expect(p.send({ kind: 'add_task', text: 'More', files: ['b.ts'] })).toEqual([]);
    expect(p.send({ kind: 'pause', afterTask: true })).toEqual([]);
    p.done();
    p.send({ kind: 'merge_result', task: 1, ok: false, detail: 'a.ts' });
    expect(p.last('say')?.say[0].text).toContain('The merge failed: a.ts');
    p.finish();
    expect(p.b.status).toBe('paused');
    expect(p.briefs(2)).toBe(0);
    p.send({ kind: 'resume' });
    expect(p.briefs(2)).toBe(1);
  });

  it('a message to a task reaches its own session', () => {
    const p = new Play([['a.ts'], ['b.ts']], 2);
    const out = p.send({ kind: 'message', task: 2, text: 'Use blue' });
    expect(out).toMatchObject([{ kind: 'say', task: 2, try: 1, say: [{ from: 'you', text: 'Use blue' }] }]);
    expect(p.task(2).owed).toEqual([]);
  });

  it('Start over stops the old agent first, then a new one gets the brief', () => {
    const p = new Play([['a.ts']]);
    expect(kindsOf(p.send({ kind: 'start_over', task: 1 }))).toEqual(['stop']);
    expect(p.kinds()).toEqual(['start', 'stop', 'start']);
    expect(p.task().tries).toMatchObject([{ result: 'replaced' }, { session: 's1.2' }]);
    // The old agent's last words change nothing.
    p.send({ kind: 'task_done', task: 1, try: 1, summary: '', commits: ['old'] });
    expect(p.task().step).toBe('build');
  });

  it('a session that cannot be resumed gets a new try and says so, and the second time the task needs you', () => {
    const p = new Play([['a.ts']]);
    p.send({ kind: 'restart' });
    const lost = () => p.send({ kind: 'session_lost', ...p.live(), reason: 'No such session' });
    expect(kindsOf(lost())).toEqual(['start']);
    expect(p.whys()).toContain('Task 1 lost its session: No such session');
    expect(kindsOf(lost())).toEqual(['needs_you']);
  });

  it('a failed merge goes back to the same agent, and the third time the task needs you', () => {
    const p = new Play([['a.ts'], ['b.ts']]);
    const fails = () => {
      p.done();
      return kindsOf(p.send({ kind: 'merge_result', task: 1, ok: false, detail: 'a.ts' }));
    };
    expect([fails(), fails(), fails()]).toEqual([['say'], ['say'], ['needs_you', 'start']]);
    expect(p.briefs()).toBe(1);
  });
});

describe('a permission', () => {
  const HOURS = 9 * 60 * MIN;
  const asks = (files: string[][], auto = false) => {
    const p = new Play(files);
    if (auto) p.b.auto = true;
    p.send({ kind: 'asking', ...p.live(), what: 'Install a package' });
    return p;
  };

  it('holds its own task for hours, while the others go on in its place', () => {
    const p = asks([['a.ts'], ['b.ts'], ['a.ts'], []]);
    expect(p.b.tasks.map((t) => t.step)).toEqual(['build', 'build', 'open', 'open']);
    p.finish(2);
    p.finish(4);
    p.send({ kind: 'time' }, HOURS);
    expect(p.b.tasks.map((t) => [t.step, t.agent])).toEqual([
      ['build', 'on'],
      ['done', 'off'],
      ['open', 'off'],
      ['done', 'off'],
    ]);
    // Its file is still its own.
    expect(p.whys()).toContain('Task 3 waits: Shares a.ts with task 1');
    expect(p.b.status).toBe('running');
    p.send({ kind: 'asking', ...p.live() });
    p.finish(1);
    p.finish(3);
    expect(p.b.status).toBe('done');
  });

  it('takes its place again once you answer', () => {
    const p = asks([['a.ts'], ['b.ts'], ['c.ts']]);
    p.send({ kind: 'asking', ...p.live() });
    p.finish(2);
    expect(p.task(3).step).toBe('open');
    p.finish(1);
    expect(p.task(3).step).toBe('build');
  });

  it('keeps a build without approval open, also after its stop time', () => {
    const p = asks([['a.ts'], ['b.ts']], true);
    p.finish(2);
    p.send({ kind: 'set', until: p.at + MIN });
    p.send({ kind: 'time' }, HOURS);
    expect([p.b.status, p.task(1).agent]).toEqual(['running', 'on']);
    p.send({ kind: 'asking', ...p.live() });
    p.finish(1);
    expect(p.b.status).toBe('done');
  });

  it('holds a pause after the running tasks, and is asked again after a restart', () => {
    const p = asks([['a.ts']]);
    p.send({ kind: 'pause', afterTask: true });
    expect(p.b.status).toBe('pausing');
    p.send({ kind: 'resume' });
    p.send({ kind: 'restart' });
    expect(p.last('resume')).toMatchObject({ task: 1, why: 'restart' });
    expect(p.task(1).asks).toBeUndefined();
  });

  it('lets no other task beside it where that has no folder of its own', () => {
    const p = new Play([['a.ts'], ['b.ts']]);
    p.send({ kind: 'asking', ...p.live(), what: 'Install a package', alone: true });
    expect(p.task(2).step).toBe('open');
  });
});

describe('a blocked task', () => {
  const blocked = () => {
    const p = new Play([['a.ts'], ['a.ts'], ['b.ts']]);
    p.send({ kind: 'task_blocked', ...p.live(), needs: { text: 'Blue or green?' } });
    return p;
  };

  it('does not stop the others, and the build waits when only blocked ones are left', () => {
    const p = blocked();
    p.finish(2);
    p.finish(3);
    expect([p.b.status, p.task(1).step, p.last('finish')]).toEqual(['running', 'blocked', undefined]);
    expect(p.send({ kind: 'answer', task: 1, text: 'Blue' })).toMatchObject([{ kind: 'say', say: [{ text: 'Blue' }] }]);
    p.finish(1);
    expect(p.b.status).toBe('done');
  });

  it('gets why its merge failed and your answer in one message', () => {
    const p = new Play([['a.ts']]);
    p.done();
    p.send({ kind: 'merge_result', task: 1, ok: false, yours: true, detail: 'a.ts is in the way' });
    expect(p.send({ kind: 'answer', task: 1, text: 'Moved it' })).toMatchObject([
      { kind: 'say', say: [{ from: 'engine' }, { from: 'you', text: 'Moved it' }] },
    ]);
  });

  it('goes on before a new task once answered, and a second answer is left out', () => {
    const p = blocked();
    p.send({ kind: 'answer', task: 1, text: 'Blue' });
    p.send({ kind: 'answer', task: 1, text: 'Green' });
    p.finish(2);
    expect(p.task(1).step).toBe('build');
    expect(p.last('say')?.say[0].text).toBe('Blue');
    expect(p.briefs(3)).toBe(0);
  });

  it('gets its answer in the same session after a restart', () => {
    const p = blocked();
    p.finish(2);
    p.finish(3);
    p.send({ kind: 'restart' });
    const out = p.send({ kind: 'answer', task: 1, text: 'Blue' });
    expect(out).toMatchObject([{ kind: 'resume', session: 's1.1', say: [{ text: 'Blue' }] }]);
  });
});

describe('what you do', () => {
  it('pause stops the agents, and resume goes on in the same sessions', () => {
    const p = new Play([['a.ts'], ['b.ts']], 2);
    expect(kindsOf(p.send({ kind: 'pause', afterTask: false }))).toEqual(['stop', 'stop']);
    expect(p.send({ kind: 'time' })).toEqual([]);
    expect(p.send({ kind: 'resume' })).toMatchObject([
      { kind: 'resume', session: 's1.1', why: 'paused' },
      { kind: 'resume', session: 's2.1', why: 'paused' },
    ]);
  });

  it('a pause during a merge keeps its result and saves after resume', () => {
    const p = new Play([['a.ts']]);
    p.done();
    p.send({ kind: 'pause', afterTask: false });
    expect(p.merged()).toEqual([]);
    expect(kindsOf(p.send({ kind: 'resume' }))).toEqual(['save']);
  });

  it('stop ends every try and nothing starts after it', () => {
    const p = new Play([['a.ts'], ['b.ts']]);
    expect(kindsOf(p.send({ kind: 'stop' }))).toEqual(['stop']);
    for (const kind of ['resume', 'restart', 'time'] as const) expect(p.send({ kind })).toEqual([]);
    expect(p.task().tries[0].result).toBe('stopped');
  });

  it('a message during the merge goes to the agent before the task is done', () => {
    const p = new Play([['a.ts']]);
    p.done();
    p.send({ kind: 'message', task: 1, text: 'Also the title' });
    expect(p.merged()).toMatchObject([{ kind: 'say', say: [{ text: 'Also the title' }] }]);
    p.finish();
    expect(p.b.status).toBe('done');
  });

  it('a task set aside stays so when its agent still reports it done', () => {
    const p = new Play([['a.ts'], ['b.ts']]);
    p.send({ kind: 'set_aside', task: 1 });
    expect(kindsOf(p.done(1))).not.toContain('merge');
    expect([p.task(1).step, p.b.queue]).toEqual(['aside', []]);
  });

  it('a message the agent had not taken in when it crashed goes along with the resume', () => {
    let b = newBuild([{ text: 'x', files: ['a.ts'] }], 1);
    const send = (e: BuildEvent) => {
      const out = step(b, e);
      b = out.build;
      return out.commands;
    };
    send({ kind: 'begin', at: 1 });
    send({ kind: 'agent_started', at: 2, task: 1, try: 1, session: 's' });
    send({ kind: 'message', at: 3, task: 1, text: 'Use blue' });
    expect(send({ kind: 'restart', at: 4 })).toMatchObject([{ kind: 'resume', say: [{ text: 'Use blue' }] }]);
  });

  it('a task added after the end is built', () => {
    const p = new Play([['a.ts']]);
    p.finish();
    p.send({ kind: 'add_task', text: 'More', files: ['a.ts'] });
    expect([p.b.status, p.task(2).step]).toEqual(['running', 'build']);
  });
});

// "What is wrong today": each of these looked like the end of the task to the old loop, which then sent it again.
describe('the brief is sent once', () => {
  const causes: Record<string, (p: Play) => void> = {
    'your own message': (p) => {
      p.send({ kind: 'message', task: 1, text: 'How far are you?' });
      p.turnEnds(false);
    },
    'a compact': (p) => {
      p.turnEnds(true);
      p.turnEnds(false);
    },
    'a helper reporting back': (p) => {
      p.turnEnds(true);
      p.turnEnds(true);
      p.turnEnds(false);
    },
    'a turn that ends while a command still runs': (p) => p.turnEnds(true),
    'a turn that ends without the task done': (p) => p.turnEnds(false),
  };
  for (const [cause, play] of Object.entries(causes))
    it(`after ${cause}`, () => {
      const p = new Play([['a.ts']]);
      play(p);
      expect(p.task().step).toBe('build');
      p.finish();
      expect(p.briefs()).toBe(1);
      expect(p.task().tries).toHaveLength(1);
      expect(p.b.status).toBe('done');
    });
});

describe('what a build waits for', () => {
  const after = (p: Play, n: number, first: number[]) => {
    p.b.tasks[n - 1].after = first;
  };

  it('starts a task only after the tasks it comes after are done', () => {
    const p = new Play([['a.ts']], 3);
    p.send({ kind: 'add_task', text: 'Two', files: ['b.ts'], after: [1] });
    expect(p.kinds(2)).toEqual([]);
    expect(p.whys()).toContain('Task 2 waits: It comes after task 1');
    p.finish(1);
    expect(p.kinds(2)).toEqual(['start']);
  });

  it('without approval it goes on past a blocked task, ends with it open, and goes on once you answer', () => {
    const p = new Play([['a.ts'], ['b.ts'], ['c.ts']]);
    p.b.auto = true;
    after(p, 3, [1]);
    p.send({ kind: 'task_blocked', ...p.live(1), needs: { text: 'Which?' } });
    p.finish(2);
    expect(p.b.status).toBe('done');
    expect(p.kinds()).not.toContain('needs_you');
    expect(p.b.tasks.map((t) => t.step)).toEqual(['blocked', 'done', 'open']);
    p.send({ kind: 'answer', task: 1, text: 'Red' });
    expect([p.b.status, p.task(1).step]).toEqual(['running', 'build']);
  });

  it('starts nothing after the stop time, and ends when what runs is done', () => {
    const p = new Play([['a.ts'], ['b.ts']]);
    p.b.until = p.at + MIN;
    p.at += 2 * MIN;
    p.finish(1);
    expect([p.b.status, p.kinds(2)]).toEqual(['done', []]);
  });

  it('ends at the stop time when only a blocked task is left', () => {
    const p = new Play([['a.ts']]);
    p.b.until = p.at + MIN;
    p.send({ kind: 'task_blocked', ...p.live(1), needs: { text: 'Which?' } });
    expect(p.last('wait')?.until).toBe(p.b.until);
    p.send({ kind: 'time' }, 2 * MIN);
    expect(p.b.status).toBe('done');
  });

  it('waits behind another build of its chat until it begins', () => {
    const b: Build = { ...newBuild([{ text: 'One', files: [] }], 1), status: 'waiting' };
    for (const e of [{ kind: 'restart' }, { kind: 'resume' }, { kind: 'time' }] as const)
      expect(step(b, { ...e, at: 1 }).commands).toEqual([]);
    expect(kindsOf(step(b, { kind: 'begin', at: 1 }).commands)).toEqual(['start']);
  });
});
