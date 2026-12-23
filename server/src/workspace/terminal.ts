import path from 'node:path';
import { OPEN, type Peer } from '../peer.js';
import { parseFrame } from '../../../shared/node/json.js';
import { OutputBuffer } from './outputBuffer.js';

const MAX = 200_000;
const TERM_GONE = 4404;
type Term = {
  id: string;
  chat: string;
  cwd: string;
  name: string;
  proc: Bun.Subprocess;
  out: OutputBuffer;
  socks: Set<Peer>;
};
const terms = new Map<string, Term>();
let seq = 0;

// `dir` is where the chat works now: a terminal opened before it got its worktree says which folder it is in.
export const listTerminals = (chat: string, dir?: string) =>
  [...terms.values()]
    .filter((t) => t.chat === chat)
    .map(({ id, name, cwd }) => ({ id, name: dir && cwd !== dir ? `${name} · ${path.basename(cwd)}` : name }));

export function createTerminal(chat: string, cwd: string) {
  // biome-ignore lint/style/noProcessEnv: the user's login shell for the terminal
  const shell = process.env.SHELL || '/bin/zsh';
  const used = new Set(listTerminals(chat).map((t) => t.name));
  const base = path.basename(shell);
  const label = (n: number) => (n === 1 ? base : `${base} ${n}`);
  let n = 1;
  while (used.has(label(n))) n++;
  const utf8 = new TextDecoder();
  const id = String(++seq);
  const socks = new Set<Peer>();
  const out = new OutputBuffer(MAX, 10, (d) => {
    for (const ws of socks) if (ws.readyState === OPEN) ws.send(d);
  });
  const proc = Bun.spawn([shell, '-l'], {
    cwd,
    // biome-ignore lint/style/noProcessEnv: the terminal inherits the server's environment
    env: { ...process.env, TERM: 'xterm-256color' },
    terminal: {
      cols: 80,
      rows: 24,
      data(_term, bytes) {
        out.push(utf8.decode(bytes, { stream: true }));
      },
    },
  });
  const t: Term = { id, chat, cwd, name: label(n), proc, out, socks };
  void t.proc.exited.then(() => {
    t.out.dispose();
    terms.delete(t.id);
    for (const ws of t.socks) ws.close(TERM_GONE);
  });
  terms.set(t.id, t);
  return { id: t.id, name: t.name };
}

export function closeTerminal(id: string) {
  const proc = terms.get(id)?.proc;
  if (proc) {
    proc.kill('SIGHUP');
    const force = setTimeout(() => proc.kill('SIGKILL'), 3_000);
    void proc.exited.then(() => clearTimeout(force));
  }
  terms.delete(id);
  return { ok: true };
}

export const closeTerminals = (chat: string) => {
  for (const t of listTerminals(chat)) closeTerminal(t.id);
};

export function attachTerminal(ws: Peer, id: string) {
  const t = terms.get(id);
  if (!t) return ws.close(TERM_GONE);
  const snap = t.out.snapshot();
  if (snap) ws.send(snap);
  t.socks.add(ws);
  ws.on('message', (raw) => {
    const m = parseFrame<{ t: string; d?: string; c?: number; r?: number }>(raw);
    if (!m) return;
    if (m.t === 'i' && typeof m.d === 'string') t.proc.terminal?.write(m.d);
    if (m.t === 'r') {
      const dim = (v: unknown) => Math.min(1000, Math.max(2, Math.floor(Number(v)) || 0));
      if (dim(m.c) > 2 || dim(m.r) > 2) t.proc.terminal?.resize(dim(m.c), dim(m.r));
    }
    if (m.t === 'c') t.out.clearLine();
  });
  ws.on('close', () => t.socks.delete(ws));
}
