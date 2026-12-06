import { readFileSync } from 'node:fs';
import type { Job, Run } from '../wiki/data/wiki';
import { describe as group, expect, test } from 'bun:test';
import { clock } from '../tasks/week/time';
import { canRunNow, describe, jobState, queued, rowNote, parseSchedule, routineGroups, scheduleOf } from './schedule';

group('job schedules', () => {
  test('read back what the form writes', () => {
    expect(parseSchedule(scheduleOf('weekly', 'fri', '16:00'))).toEqual({ kind: 'weekly', day: 'fri', time: '16:00' });
    expect(scheduleOf('hourly', 'mon', '08:00')).toBe('hourly');
  });
  const shared: {
    name: string;
    schedule: string | null;
    kind: ReturnType<typeof parseSchedule>['kind'];
    day: string;
    time: string;
    written: string | null;
  }[] = JSON.parse(readFileSync(new URL('../../../../shared/fixtures/job-schedule.json', import.meta.url), 'utf8'));
  for (const c of shared) {
    test(`shared with the phone: ${c.name}`, () => {
      const p = parseSchedule(c.schedule);
      expect(p).toEqual({ kind: c.kind, day: c.day, time: c.time });
      if (c.written) expect(scheduleOf(p.kind, p.day, p.time)).toBe(c.written);
    });
  }
  test('describe in words', () => {
    expect(describe('weekdays 07:30')).toBe('Weekdays at 07:30');
    expect(describe('weekly fri 16:00')).toBe('Fridays at 16:00');
    expect(describe('daily 9:05')).toBe('Every day at 09:05');
    expect(describe('hourly')).toBe('Every hour');
  });
});

group('rowNote', () => {
  const job = { id: 'j', profile: 'work', enabled: 1, next_run_at: null } as Job;
  test('queued or off has no note, the badge says it', () => {
    expect(rowNote({ ...job, enabled: 0, next_run_at: 100 }, [], 200, [])).toBeNull();
    expect(rowNote({ ...job, enabled: 0 }, [], 200, [])).toBeNull();
    expect(rowNote({ ...job, next_run_at: 100 }, [], 200, [])).toBeNull();
  });
  test('an enabled job shows its next run when set', () => {
    expect(rowNote({ ...job, next_run_at: 5000 }, [], 200, [])).toMatch(/^Next /);
    expect(rowNote(job, [], 200, [])).toBeNull();
  });
});

group('queued', () => {
  const job = { id: 'j', profile: 'work', next_run_at: 100 } as Job;
  const run = (status: string) => ({ id: 'r', profile: 'work', job_id: 'j', status, deleted: 0 }) as Run;
  test('a past next run with nothing running', () => {
    expect(queued(job, [], 200)).toBe(true);
    expect(queued(job, [run('ok')], 200)).toBe(true);
    expect(queued(job, [run('running')], 200)).toBe(false);
    expect(queued(job, [], 50)).toBe(false);
    expect(queued({ ...job, next_run_at: null }, [], 200)).toBe(false);
  });
});

group('canRunNow', () => {
  const job = { id: 'j', profile: 'work', prompt: 'Go', next_run_at: null } as Job;
  const run = (status: string) => ({ id: 'r', profile: 'work', job_id: 'j', status, deleted: 0 }) as Run;
  test('blocked while running, queued or with a blank prompt', () => {
    expect(canRunNow(job, [], 200)).toBe(true);
    expect(canRunNow(job, [run('error')], 200)).toBe(true);
    expect(canRunNow(job, [run('running')], 200)).toBe(false);
    expect(canRunNow({ ...job, next_run_at: 100 }, [], 200)).toBe(false);
    expect(canRunNow({ ...job, prompt: '  ' }, [], 200)).toBe(false);
    expect(canRunNow({ ...job, prompt: null }, [], 200)).toBe(false);
  });
});

group('jobState', () => {
  const job = { id: 'j', profile: 'work', enabled: 1, next_run_at: null } as Job;
  const run = (status: string) => ({ id: 'r', job_id: 'j', profile: 'work', status, started_at: 1 }) as Run;
  test('one badge in the order Running, Queued, Failed, Off', () => {
    expect(jobState(job, [run('running')], 10, [])).toEqual({ status: 'running' });
    expect(jobState({ ...job, next_run_at: 5 }, [run('error')], 10, [])).toEqual({
      status: 'waiting',
      reason: 'Queued',
    });
    expect(jobState(job, [run('error')], 10, [])).toEqual({ status: 'failed' });
    expect(jobState({ ...job, enabled: 0 }, [run('ok')], 10, [])).toEqual({ status: 'skipped', reason: 'Off' });
    expect(jobState(job, [run('ok')], 10, [])).toBeNull();
  });
  test('a queued job under its profile pause says why', () => {
    const held = [{ scan: 'jobs:work', reason: 'Claude usage limit', until: 20_000 }];
    const reason = `Usage limit until ${clock(20_000)}`;
    expect(jobState({ ...job, next_run_at: 5 }, [], 10, held)).toEqual({ status: 'waiting', reason });
    expect(rowNote({ ...job, next_run_at: 5 }, [], 10, held)).toBe(reason);
    expect(jobState(job, [run('error')], 10, held)).toEqual({ status: 'failed' });
  });
});

group('routine groups', () => {
  const job = (id: string, enabled: number) => ({ id, profile: 'work', name: id, enabled }) as Job;
  const run = (job_id: string, status: string, output = '', started_at = 1) =>
    ({ id: `${job_id}${started_at}`, profile: 'work', job_id, status, output, started_at, finished_at: 9 }) as Run;
  test('sort routines into Running, Planned and Done with the newest run as icon and result', () => {
    const groups = routineGroups(
      [job('a', 1), job('b', 1), job('c', 0), job('d', 1)],
      [run('a', 'running'), run('b', 'ok', '## Two new tasks\n- one'), run('c', 'error'), run('b', 'error', '', 0)],
    );
    expect(groups.map((g) => [g.group, g.rows.map((r) => [r.job.id, r.state, r.result])])).toEqual([
      ['running', [['a', 'running', 'Running']]],
      [
        'planned',
        [
          ['b', 'done', 'Two new tasks'],
          ['d', null, ''],
        ],
      ],
      ['done', [['c', 'failed', 'Failed']]],
    ]);
    expect(routineGroups([job('q', 1)], [run('q', 'ok', 'NOTHING NEW today')])[0].rows[0].result).toBe('Nothing new');
    expect(routineGroups([], [])).toEqual([]);
  });
});
