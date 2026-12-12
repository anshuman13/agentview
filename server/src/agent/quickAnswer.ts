import { freshAccount, verifyLimit } from './claude/accounts.js';
import { haiku } from './claude/haiku.js';

// A one-turn Haiku answer on the account a new chat in `cwd` would use; '' when it fails or times out.
export async function quickAnswer(prompt: string, cwd: string, timeout = 30_000) {
  const account = freshAccount(cwd);
  if (await verifyLimit(account)) throw new Error('The account is at its usage limit');
  return haiku(prompt, account, timeout);
}
