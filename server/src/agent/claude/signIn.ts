import path from 'node:path';
import { ACCOUNT_LABEL, type Account } from '../../../../shared/protocol.js';
import { readJsonSync, writeJsonSync } from '../../../../shared/node/json.js';
import { STATE_DIR } from '../../config.js';
import { log } from '../../log.js';
import { accountLabels } from '../../settings.js';
import type { ProviderLogin } from '../types.js';
import { accountUsed, signedIn } from './accounts.js';
import { accountEnv, whoIs } from './who.js';

// When each account's sign-in was refused. The agent host writes it; the API server reads it and clears
// an account that signed in again.
const FILE = path.join(STATE_DIR, 'claude-signin.json');
type Refused = Partial<Record<Account, number>>;

const refused = (): Refused => readJsonSync<Refused | null>(FILE, null) ?? {};

export function signInState(a: Account, isIn = signedIn(a)): ProviderLogin['state'] {
  if (refused()[a] !== undefined) return 'lost';
  if (isIn) return 'in';
  return accountUsed(a) ? 'lost' : 'none';
}

export function claudeLogins(): Promise<ProviderLogin[]> {
  const labels = accountLabels();
  const login = async (a: Account): Promise<ProviderLogin> => {
    const who = await whoIs(a);
    return {
      id: `claude:${a}`,
      name: `The ${labels[a]} Claude account`,
      state: signInState(a, who?.signedIn),
      run: {
        cmd: ['claude', 'auth', 'login', '--claudeai'],
        env: accountEnv(a),
        paste: true,
        done: () => clearRefused(a),
      },
      account: { slot: labels[a], who },
    };
  };
  return Promise.all((Object.keys(ACCOUNT_LABEL) as Account[]).map(login));
}

function clearRefused(a: Account) {
  const { [a]: at, ...rest } = refused();
  if (at !== undefined) writeJsonSync(FILE, rest);
}

type Message = {
  type: string;
  subtype?: string;
  error?: string;
  is_error?: boolean;
  usage?: unknown;
};

// A refused turn marks the account and the next good one clears it. A command the CLI answers itself, such as /cost,
// also ends well but never reached the account, so a good turn is one with output tokens.
// No account: a chat on OpenRouter.
export function noteSignIn(a: Account | null, m: Message, now = Date.now()) {
  if (!a) return;
  const bad = m.type === 'assistant' && m.error === 'authentication_failed';
  const tokens = (m.usage as { output_tokens?: number } | null | undefined)?.output_tokens ?? 0;
  const good = m.type === 'result' && m.subtype === 'success' && !m.is_error && tokens > 0;
  if (!bad && !good) return;
  const { [a]: at, ...rest } = refused();
  if (bad === (at !== undefined)) return;
  try {
    writeJsonSync(FILE, bad ? { ...rest, [a]: now } : rest);
  } catch (err) {
    log('claude', 'sign-in state not saved', err);
  }
}
