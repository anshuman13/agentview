import os from 'node:os';
import { personalRoot } from '../settings.js';
import { recordCall } from '../usage/calls.js';
import { freshAccount, verifyLimit } from './claude/accounts.js';
import { type OneShotResult, oneShot } from './claude/oneShot.js';

export type AskInput = {
  prompt: string;
  webSearch: boolean;
  schema?: Record<string, unknown>;
  model: string;
  // Names the caller in usage rows as `ask:<caller>`.
  caller: string;
  signal?: AbortSignal;
};

// Thrown when the account a new personal chat would use is at its usage limit.
export class AskLimitError extends Error {}

const deps = { freshAccount, verifyLimit, oneShot, recordCall, personalRoot };

// One read-only Claude query for an app on this Mac, on the account a new personal chat would use; its tokens go to usage.db.
export async function ask(input: AskInput, d = deps): Promise<OneShotResult> {
  const account = d.freshAccount(d.personalRoot() || os.homedir());
  if (await d.verifyLimit(account)) throw new AskLimitError('The account is at its usage limit');
  const r = await d.oneShot({
    prompt: input.prompt,
    account,
    model: input.model,
    tools: input.webSearch ? ['WebSearch', 'WebFetch'] : [],
    schema: input.schema,
    signal: input.signal,
  });
  for (const m of r.messages) d.recordCall(account, `ask:${input.caller}`, m);
  return r;
}
