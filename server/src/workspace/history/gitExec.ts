import { execText } from '../../execText.js';

export async function git(cwd: string, args: string[], ok = [0], env?: Record<string, string>, input?: string) {
  // Long enough for a signing prompt or a slow hook, short enough that a request never hangs for good.
  return execText('git', args, {
    cwd,
    input,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 300_000,
    ok,
    // biome-ignore lint/style/noProcessEnv: git inherits the server's environment
    ...(env && { env: { ...process.env, ...env } }),
  });
}
