import { expect, test } from 'bun:test';
import type { pushNtfy } from '../../../shared/node/ntfy.js';
import { openDb, setMeta } from '../core/db.js';
import { replyToCommand } from './commands.js';
import { awayDigest, dayDigest } from './digest.js';
import { ANSWERED } from './post.js';

const NOW = new Date(2026, 9, 28, 17, 30).getTime();

const recorder = () => {
  const extras: unknown[] = [];
  const push: typeof pushNtfy = async (...a) => {
    extras.push(a[5]);
    return true;
  };
  return { extras, push };
};

test('both digests open Mordin as Finished', async () => {
  const { extras, push } = recorder();
  const db = openDb(':memory:');
  db.prepare("INSERT INTO replies (profile, id, status, at) VALUES ('work', 'u1', 'sent', ?)").run(NOW - 1000);
  const away = { from: '2026-10-27', to: '2026-10-29', backup: 'Kim' };
  expect(await awayDigest(db, { enabled: true, auto_send: true, away }, NOW, push)).not.toBeNull();
  expect(await dayDigest(db, { enabled: true }, NOW, push)).not.toBeNull();
  const mordin = { kind: 'finished', target: { type: 'view', id: 'mordin' } };
  expect(extras).toEqual([mordin, mordin]);
});

test('a command reply that did not get into Slack is sent as Failed with its routine', async () => {
  const { extras, push } = recorder();
  const db = openDb(':memory:');
  for (const post of [
    async () => ANSWERED,
    async () => {
      throw new Error('Slack down');
    },
  ]) {
    setMeta(db, 'cmd:j1', 'https://x.slack.com/archives/C1/p1');
    await replyToCommand(db, 'j1', true, 'Done', post, push);
  }
  const failed = { kind: 'failed', target: { type: 'routine', id: 'j1', profile: 'work' } };
  expect(extras).toEqual([failed, failed]);
});
