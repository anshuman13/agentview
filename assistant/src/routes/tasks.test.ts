import { expect, spyOn, test } from 'bun:test';
import * as ntfy from '../../../shared/node/ntfy.js';
import { openDb } from '../core/db.js';
import { type HubCtx, Reply } from './http.js';
import { taskRoutes } from './tasks.js';

test('the result of a pressed Send reply names the ask, and is Failed when nothing was sent', async () => {
  const push = spyOn(ntfy, 'pushNtfy').mockImplementation(async () => true);
  try {
    const db = openDb(':memory:');
    db.prepare("INSERT INTO replies (profile, id, status, at) VALUES ('work', 'u1', 'sent', 1)").run();
    const press = async (id: string) => {
      const url = new URL(`http://hub/slack/reply?id=${id}`);
      const res = new Reply();
      const req = new Request(url, { method: 'POST' });
      await taskRoutes['POST /slack/reply']({ req, res, url, getDb: () => db } as unknown as HubCtx);
      await Bun.sleep(5);
      return [push.mock.lastCall?.[0], push.mock.lastCall?.[5]];
    };
    const target = (id: string) => ({ type: 'task', id, profile: 'work' }) as const;
    expect(await press('u1')).toEqual(['Reply sent', { kind: 'finished', target: target('u1') }]);
    expect(await press('u2')).toEqual(['Not sent: no draft for this ask', { kind: 'failed', target: target('u2') }]);
  } finally {
    push.mockRestore();
  }
});
