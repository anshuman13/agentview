import type { SignIn } from '../../../shared/workspace/setup.js';
import { eachChunk } from '../../../shared/node/exec.js';
import type { ProviderLogin } from './types.js';

type Attempt = {
  view: SignIn;
  proc: Bun.Subprocess<'pipe', 'pipe', 'pipe'>;
  // Settles once the link is there or the login has ended.
  ready: Promise<void>;
  ended: Promise<void>;
};

const LINK_MS = 20_000;
const CODE_MS = 45_000;
// Codex's own code expires after 15 minutes.
const OPEN_MS = 15 * 60_000;

const attempts = new Map<string, Attempt>();

const within = (p: Promise<void>, ms: number) => {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([p, new Promise<void>((r) => (timer = setTimeout(r, ms)))]).finally(() => clearTimeout(timer));
};

// The link the CLI prints and, for a login that takes no code back, the code to type on that page. Both count only once
// the text after them has arrived, so a link cut in two by the pipe is not used.
export function readPrompt(output: string, paste: boolean): Pick<SignIn, 'url' | 'userCode'> | null {
  const text = Bun.stripANSI(output);
  const url = /https:\/\/\S+(?=\s)/.exec(text)?.[0];
  if (!url) return null;
  if (paste) return { url };
  const userCode = /^\s*([A-Z0-9]{4,}-[A-Z0-9]{4,})\s*\n/m.exec(text)?.[1];
  return userCode ? { url, userCode } : null;
}

const lastLine = (output: string) =>
  Bun.stripANSI(output)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.includes('https://'))
    .at(-1);

function open(id: string, run: NonNullable<ProviderLogin['run']>, slot?: string): Attempt {
  const proc = Bun.spawn(run.cmd, {
    // The app opens the link, so the CLI must not open a browser on this Mac.
    // biome-ignore lint/style/noProcessEnv: the CLI inherits the server's environment
    env: { ...process.env, ...run.env, BROWSER: '/usr/bin/true' },
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: OPEN_MS,
  });
  const view: SignIn = { id, state: 'waiting', paste: run.paste, ...(slot && { slot }) };
  let output = '';
  let errors = '';
  let linked = () => {
    // Replaced by the resolve of the promise below.
  };
  const link = new Promise<void>((r) => (linked = r));
  const read = () => {
    const found = view.url ? null : (readPrompt(output, run.paste) ?? readPrompt(errors, run.paste));
    if (!found) return;
    Object.assign(view, found);
    linked();
  };
  const finish = async () => {
    await Promise.all([
      eachChunk(proc.stdout, (s) => {
        output += s;
        read();
      }),
      eachChunk(proc.stderr, (s) => {
        errors += s;
        read();
      }),
      proc.exited,
    ]);
    if (proc.exitCode === 0) {
      run.done();
      view.state = 'done';
      return;
    }
    view.state = 'failed';
    view.error = proc.signalCode
      ? 'The sign-in took too long'
      : (lastLine(errors) ?? lastLine(output) ?? 'The sign-in failed');
  };
  const ended = finish();
  return { view, proc, ended, ready: Promise.race([link, ended]) };
}

export const signInView = (id: string) => attempts.get(id)?.view ?? null;

// Starts the CLI's own login and answers once its link is known. One that still waits is used again.
export async function startSignIn({ id, run, account }: ProviderLogin, linkMs = LINK_MS): Promise<SignIn> {
  if (!run) throw new Error(`${id} has no sign-in`);
  let a = attempts.get(id);
  if (a?.view.state !== 'waiting') {
    a = open(id, run, account?.slot);
    attempts.set(id, a);
  }
  await within(a.ready, linkMs);
  if (a.view.state === 'waiting' && !a.view.url) {
    cancelSignIn(id);
    return { ...a.view, state: 'failed', error: 'The CLI gave no sign-in link' };
  }
  return a.view;
}

// Null when no sign-in waits for a code. The code is a credential: it goes to the CLI only, never to a log.
export async function sendSignInCode(id: string, code: string): Promise<SignIn | null> {
  const a = attempts.get(id);
  if (a?.view.state !== 'waiting' || !a.view.paste) return null;
  a.proc.stdin.write(`${code}\n`);
  await a.proc.stdin.flush();
  await within(a.ended, CODE_MS);
  return a.view;
}

export function cancelSignIn(id: string) {
  const a = attempts.get(id);
  attempts.delete(id);
  a?.proc.kill();
}

// The Claude CLI goes on waiting when its input closes.
process.on('exit', () => {
  for (const id of [...attempts.keys()]) cancelSignIn(id);
});
