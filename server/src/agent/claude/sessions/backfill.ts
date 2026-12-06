import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Account } from '../../../../../shared/protocol.js';
import { errText } from '../../../../../shared/util.js';
import { chatAccount } from '../accounts.js';
import { profileOf } from '../../../settings.js';
import { CLAUDE_DIR } from './history.js';
import { type CallMessage, callRow } from '../../../usage/calls.js';
import { type CallRow, getMeta, saveCalls, setMeta } from '../../../usage/store.js';

type Line = { type?: string; sessionId?: string; timestamp?: string; cwd?: string; message?: CallMessage };

// The usage row of an assistant line with usage, a session and a time; nothing for any other line.
function lineRow(l: Line) {
  if (l.type !== 'assistant' || !l.message?.usage || !l.sessionId) return null;
  const at = Date.parse(l.timestamp ?? '');
  if (!at) return null;
  const known = chatAccount(l.sessionId);
  const account: Account = known ?? (l.cwd && profileOf(l.cwd) === 'personal' ? 'main' : 'alt');
  return callRow(account, l.sessionId, l.message, at, !known);
}

async function fileRows(file: string) {
  const rows: CallRow[] = [];
  for await (const text of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    if (!text.includes('"usage"')) continue;
    let l: Line;
    try {
      l = JSON.parse(text);
    } catch {
      continue;
    }
    const row = lineRow(l);
    if (row) rows.push(row);
  }
  return rows;
}

// Reads every transcript once, one file at a time; message ids already stored are skipped.
export async function backfill(root = path.join(CLAUDE_DIR, 'projects')) {
  const files = (await readdir(root, { recursive: true }).catch(() => [] as string[]))
    .filter((f) => f.endsWith('.jsonl'))
    .sort();
  let added = 0;
  for (const f of files) {
    try {
      added += saveCalls(await fileRows(path.join(root, f)));
    } catch (err) {
      console.error(`usage backfill ${f}:`, errText(err));
    }
    await new Promise((r) => setImmediate(r));
  }
  setMeta('backfilled_at', String(Date.now()));
  return added;
}

export function backfillOnce() {
  if (getMeta('backfilled_at')) return;
  backfill().then(
    (n) => console.log(`usage backfill stored ${n} calls`),
    (err) => console.error('usage backfill:', errText(err)),
  );
}
