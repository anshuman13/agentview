import type { Account } from '../../../../shared/protocol.js';
import { oneShot } from './oneShot.js';

// One Haiku turn with no tools or settings; '' when it fails, is aborted after `timeout` ms or answers nothing.
export async function haiku(prompt: string, account: Account, timeout: number) {
  const r = await oneShot({
    prompt,
    account,
    model: 'haiku',
    tools: [],
    maxTurns: 1,
    signal: AbortSignal.timeout(timeout),
  });
  return r.error ? '' : r.text;
}
