import { readFileSync } from 'node:fs';
import type { Job, Run } from '../wiki/data/wiki';
import { describe as group, expect, test } from 'bun:test';
import { canRunNow, jobState, parseSchedule, scheduleOf } from './schedule';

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
  test('follows the cases shared with the phone', () => {
    for (const c of shared) {
      const p = parseSchedule(c.schedule);
      expect([c.name, p]).toEqual([c.name, { kind: c.kind, day: c.day, time: c.time }]);
      if (c.written) expect(scheduleOf(p.kind, p.day, p.time)).toBe(c.written);
    }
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
});
