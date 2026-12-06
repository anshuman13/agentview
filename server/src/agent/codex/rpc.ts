import os from 'node:os';
import { eachLine } from '../../../../shared/node/exec.js';
import { errText } from '../../../../shared/util.js';
import { codexBin } from './binary.js';
import { RpcCalls } from '../../rpcCalls.js';

export type RpcHandlers = {
  // biome-ignore lint/suspicious/noExplicitAny: JSON-RPC params differ per method; each handler reads its method's own fields with optional chaining
  notification(method: string, params: any): void;
  // Answers a request the app-server makes of us (an approval); a throw becomes a JSON-RPC error.
  // biome-ignore lint/suspicious/noExplicitAny: JSON-RPC params differ per method; each handler reads its method's own fields with optional chaining
  request(method: string, params: any): Promise<unknown>;
  exit(): void;
};

// JSON-RPC over the stdio of one `codex app-server` process, one message per line.
export class CodexRpc {
  private proc: Bun.Subprocess<'pipe', 'pipe', 'ignore'> | null = null;
  private calls = new RpcCalls();
  private closed = false;

  constructor(
    cwd: string,
    private handlers: RpcHandlers,
  ) {
    // A command that cannot start fails the requests made right after, as a process that died at once would.
    try {
      this.proc = Bun.spawn([codexBin(), 'app-server'], { cwd, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' });
    } catch (err) {
      queueMicrotask(() => this.end(err as Error));
      return;
    }
    void eachLine(this.proc.stdout, (line) => this.onLine(line)).catch(() => undefined);
    void this.proc.exited.then(() => this.end(new Error('The codex process ended')));
  }

  static async open(cwd: string, handlers: RpcHandlers) {
    const rpc = new CodexRpc(cwd, handlers);
    try {
      await rpc.initialize();
    } catch (err) {
      rpc.close();
      throw err;
    }
    return rpc;
  }

  // A process that only answers our requests, for reads that need no chat.
  static openQuiet(cwd: string) {
    return CodexRpc.open(cwd, {
      notification: () => undefined,
      request: () => Promise.reject(new Error('unsupported')),
      exit: () => undefined,
    });
  }

  // Hands an initialized process to a chat, which then gets its notifications and requests; null once it has ended.
  adopt(handlers: RpcHandlers) {
    if (this.closed) return null;
    this.handlers = handlers;
    return this;
  }

  async initialize() {
    await this.request('initialize', {
      clientInfo: { name: 'agentview', title: 'AgentView', version: '1' },
      capabilities: null,
    });
    this.send({ method: 'initialized' });
  }

  // biome-ignore lint/suspicious/noExplicitAny: callers name the answer type; the default keeps untyped one-off reads short
  request<T = any>(method: string, params?: unknown): Promise<T> {
    if (this.closed) return Promise.reject(new Error('The codex process ended'));
    const { id, answer } = this.calls.start<T>();
    this.send({ id, method, ...(params !== undefined && { params }) });
    return answer;
  }

  close() {
    this.end(new Error('The codex process was closed'), false);
    this.proc?.kill();
    return this.proc?.exited;
  }

  private send(msg: object) {
    try {
      this.proc?.stdin.write(`${JSON.stringify(msg)}\n`);
      this.proc?.stdin.flush();
    } catch {
      // The process is gone; its exit handler reports that.
    }
  }

  private end(err: Error, report = true) {
    if (this.closed) return;
    this.closed = true;
    this.calls.failAll(err);
    if (report) this.handlers.exit();
  }

  private onLine(line: string) {
    let msg: { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message?: string } };
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.method && msg.id !== undefined) {
      const id = msg.id;
      this.handlers.request(msg.method, msg.params).then(
        (result) => this.send({ id, result }),
        (err) => this.send({ id, error: { code: -32601, message: errText(err) } }),
      );
    } else if (msg.method) this.handlers.notification(msg.method, msg.params);
    else if (msg.id !== undefined)
      this.calls.settle(msg.id, msg.error && new Error(msg.error.message ?? 'codex request failed'), msg.result);
  }
}

const ADMIN_IDLE_MS = 5 * 60_000;
let admin: { rpc: Promise<CodexRpc>; timer?: ReturnType<typeof setTimeout> } | null = null;
let adminApps: unknown[] | null = null;

// The app list the admin process last pushed (`app/list/updated`), which comes from its cache within a second.
export const cachedApps = <T>() => adminApps as T[] | null;

// One shared process for reads and config writes made outside a chat, started on first use and stopped after
// idleMs without a call. It never borrows a chat's process.
export function codexAdmin(idleMs = ADMIN_IDLE_MS): Promise<CodexRpc> {
  if (!admin) {
    const rpc = CodexRpc.open(os.homedir(), {
      notification: (method, params) => {
        if (method === 'app/list/updated') adminApps = params.data;
      },
      request: () => Promise.reject(new Error('unsupported')),
      exit: () => dropAdmin(cur),
    });
    const cur = { rpc };
    rpc.catch(() => dropAdmin(cur));
    admin = cur;
  }
  const cur = admin;
  clearTimeout(cur.timer);
  cur.timer = setTimeout(() => {
    dropAdmin(cur);
    void cur.rpc.then(
      (rpc) => rpc.close(),
      () => undefined,
    );
  }, idleMs);
  cur.timer.unref?.();
  return cur.rpc;
}

function dropAdmin(cur: NonNullable<typeof admin>) {
  if (admin !== cur) return;
  clearTimeout(cur.timer);
  admin = null;
}
