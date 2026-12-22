import os from 'node:os';
import { type ExecError, exec } from '../../../../shared/node/exec.js';
import type { Account } from '../../../../shared/protocol.js';
import type { Who } from '../types.js';
import { configDir } from './accounts.js';

// What the CLI needs to act on this account. The main login is found only without CLAUDE_CONFIG_DIR: the CLI keeps the
// login of a folder it is given, ~/.claude too, apart from its own.
export const accountEnv = (a: Account) => ({ CLAUDE_CONFIG_DIR: configDir(a) });

type Status = { loggedIn?: unknown; email?: string | null; orgId?: string | null; orgName?: string | null };

// Who the account is signed in as, from `claude auth status`; null when the CLI does not say. The answer goes to the
// apps only, never to a log.
export async function whoIs(a: Account): Promise<Who | null> {
  // biome-ignore lint/style/noProcessEnv: the Claude CLI inherits the server's environment
  const env = { ...process.env, ...accountEnv(a) };
  const out = await exec('claude', ['auth', 'status', '--json'], { cwd: os.tmpdir(), env, timeout: 10_000 }).then(
    (r) => r.stdout,
    // Signed out exits 1 and still prints its answer.
    (err: ExecError) => err.stdout ?? '',
  );
  let s: Status;
  try {
    s = JSON.parse(out);
  } catch {
    return null;
  }
  if (typeof s?.loggedIn !== 'boolean') return null;
  return {
    signedIn: s.loggedIn,
    ...(s.email && { email: s.email }),
    ...(s.orgId && { orgId: s.orgId }),
    ...(s.orgName && { org: s.orgName }),
  };
}
