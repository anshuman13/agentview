import type { Account } from '../../../../shared/protocol.js';
import { oneShot } from './oneShot.js';

export async function haiku(prompt: string, account: Account, timeout: number) {
  const r = await oneShot({
    prompt,
    account,
    model: 'haiku',
    tools: [],
    maxTurns: 1,
    signal: AbortSignal.timeout(timeout),
  });
  if (r.error) throw new Error(r.error);
  return r.text;
}
