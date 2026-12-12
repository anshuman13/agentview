export type ExecOptions = {
  cwd?: string;
  env?: Record<string, string | undefined>;
  timeout?: number;
  maxBuffer?: number;
  input?: string;
  // Called with each piece of stdout and stderr as it arrives.
  onOutput?: (stream: 'stdout' | 'stderr', text: string) => void;
  // Aborting kills the command and everything it started, such as a hook.
  signal?: AbortSignal;
};

async function readAll(stream: ReadableStream<Uint8Array>, on?: (text: string) => void) {
  if (!on) return new Response(stream).text();
  let all = '';
  await eachChunk(stream, (s) => {
    all += s;
    on(s);
  });
  return all;
}
export type ExecError = Error & { code?: number | string; stdout?: string; stderr?: string; killed?: boolean };

// Runs a command to its end. Rejects like Node's execFile: code is the exit code, or 'ENOENT' for a missing command,
// and killed is set when the timeout or maxBuffer stopped it.
export async function exec(cmd: string, args: string[], opts: ExecOptions = {}) {
  const proc = Bun.spawn([cmd, ...args], {
    cwd: opts.cwd,
    env: opts.env,
    stdin: opts.input === undefined ? 'ignore' : new Blob([opts.input]),
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: opts.timeout,
    maxBuffer: opts.maxBuffer ?? 1024 * 1024,
    detached: !!opts.signal,
  });
  const stop = () => {
    try {
      process.kill(-proc.pid, 'SIGTERM');
    } catch {
      // it already exited
    }
  };
  if (opts.signal?.aborted) stop();
  opts.signal?.addEventListener('abort', stop, { once: true });
  const [stdout, stderr, code] = await Promise.all([
    readAll(proc.stdout, opts.onOutput && ((s) => opts.onOutput?.('stdout', s))),
    readAll(proc.stderr, opts.onOutput && ((s) => opts.onOutput?.('stderr', s))),
    proc.exited,
  ]);
  opts.signal?.removeEventListener('abort', stop);
  // Bun sets proc.killed after any exit; a signal is what tells a stopped command apart.
  const killed = proc.signalCode !== null;
  if (code === 0 && !killed) return { stdout, stderr };
  const why = killed ? `was stopped (${proc.signalCode})` : `failed with code ${code}`;
  throw Object.assign(new Error(`Command ${why}: ${[cmd, ...args].join(' ')}\n${stderr}`), {
    code: killed ? undefined : code,
    stdout,
    stderr,
    killed,
  }) as ExecError;
}

// The same, blocking; for start-up checks that must answer before anything else runs.
export function execSync(cmd: string, args: string[], opts: Pick<ExecOptions, 'timeout' | 'maxBuffer'> = {}) {
  const r = Bun.spawnSync([cmd, ...args], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
    timeout: opts.timeout,
    maxBuffer: opts.maxBuffer,
  });
  if (!r.success)
    throw Object.assign(new Error(`Command failed: ${cmd}`), {
      code: r.exitCode ?? undefined,
      killed: r.exitedDueToTimeout || r.exitedDueToMaxBuffer,
    });
  return r.stdout.toString();
}

// Calls on with each line a long-running process prints; the last line counts even without a newline.
// Each chunk is searched once, so a long line costs no more than its length. A line past max is dropped and tooLong called.
export async function eachLine(
  stream: ReadableStream<Uint8Array>,
  on: (line: string) => void,
  max = Infinity,
  tooLong?: () => void,
) {
  const text = new TextDecoder();
  let parts: string[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const s = text.decode(chunk, { stream: true });
    let start = 0;
    let i = s.indexOf('\n', start);
    while (i >= 0) {
      parts.push(s.slice(start, i));
      on(parts.join(''));
      parts = [];
      size = 0;
      start = i + 1;
      i = s.indexOf('\n', start);
    }
    if (start < s.length) {
      parts.push(s.slice(start));
      size += s.length - start;
    }
    if (size > max) {
      parts = [];
      size = 0;
      tooLong?.();
    }
  }
  if (parts.length) on(parts.join(''));
}

// Calls on with each piece of text a long-running process prints.
export async function eachChunk(stream: ReadableStream<Uint8Array>, on: (text: string) => void) {
  const text = new TextDecoder();
  for await (const chunk of stream) on(text.decode(chunk, { stream: true }));
}
