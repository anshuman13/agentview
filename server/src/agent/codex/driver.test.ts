import { describe, expect, it, spyOn } from 'bun:test';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { Checkpoints } from './checkpoints.js';
import { CodexDriver } from './driver.js';
import { CodexRpc } from './rpc.js';
import { STATE_DIR } from '../../config.js';
import { callsSince, closeStore } from '../../usage/store.js';

function setup(running: boolean, steer: () => Promise<unknown>) {
  const calls: Array<{ method: string; params: any }> = [];
  const started: string[] = [];
  const results: unknown[] = [];
  const host: any = {
    cwd: '/tmp',
    state: { session: { running, permissionMode: 'default' } },
    turnStarted: (why: string) => void started.push(why),
    turnResult: (r: unknown) => void results.push(r),
    system: () => undefined,
    setSession: () => undefined,
  };
  const d: any = new CodexDriver(host);
  d.ready = Promise.resolve();
  d.threadId = 't1';
  d.turnId = 'turn1';
  d.rpc = {
    request: async (method: string, params: any) => {
      calls.push({ method, params });
      if (method === 'turn/steer') return steer();
      return { turn: { id: 'turn2' } };
    },
  };
  return { d, calls, started, results };
}

describe('deliver', () => {
  it('marks a steered message as taken once the steer is accepted', async () => {
    const { d, calls } = setup(true, () => Promise.resolve({}));
    const taken: string[] = [];
    d.host.taken = (id: string) => void taken.push(id);
    await d.deliver('hello', true, false, d.stops, 'm1');
    expect(calls.map((c) => c.method)).toEqual(['turn/steer']);
    expect(taken).toEqual(['m1']);
    expect(d.read('m1')).toBe(true);
    expect(d.read('m2')).toBe(false);
  });
  it('drops a prompt that Stop came before, and interrupts one whose turn was starting', async () => {
    const early = setup(false, () => Promise.resolve());
    early.d.turnId = null;
    const stops = early.d.stops;
    await early.d.interrupt();
    await early.d.deliver('hi', false, false, stops);
    expect(early.calls).toEqual([]);
    expect(early.results).toMatchObject([{ ok: false, text: 'Stopped' }]);
    const starting = setup(false, () => Promise.resolve());
    starting.d.turnId = null;
    const request = starting.d.rpc.request;
    starting.d.rpc.request = async (method: string, params: any) => {
      const r = await request(method, params);
      if (method === 'turn/start') starting.d.stops++;
      return r;
    };
    await starting.d.deliver('hi', false);
    expect(starting.calls.map((c) => c.method)).toEqual(['turn/start', 'turn/interrupt']);
  });
});

describe('a chat that went back', () => {
  it('goes on in a copy of the thread up to there, or in a new one before the first message', async () => {
    const { d, calls } = setup(false, () => Promise.resolve());
    const request = d.rpc.request;
    d.rpc.request = async (method: string, params: { threadId?: string }) => {
      const r = await request(method, params);
      return method.startsWith('thread/') ? { thread: { id: method === 'thread/start' ? 'new' : params.threadId } } : r;
    };
    d.forkThread = async (id: string, last: (t: unknown) => string) => `${id} up to ${last({ turns: [] })}`;
    let went = 0;
    Object.assign(d.host, { wentOn: () => went++, setSession: () => undefined });
    d.goTo({ prompt: 'p2', after: 'turn7' });
    await d.deliver('again', false);
    await d.deliver('more', false);
    d.goTo({ prompt: 'p1', after: null });
    await d.deliver('from the start', false);
    const turns = calls.filter((c) => c.method === 'turn/start').map((c) => c.params.threadId);
    expect(turns).toEqual(['t1 up to turn7', 't1 up to turn7', 'new']);
    expect(went).toBe(2);
  });
});

describe('going back after a restart', () => {
  it('knows the turn of each message in the thread, and its files', async () => {
    const said = (id: string) => ({ type: 'userMessage', id, content: [{ type: 'text', text: id }] });
    const turns = ['a', 'b', 'c'].map((t) => ({ id: `turn-${t}`, items: [said(`${t}1`), said(`${t}2`)] }));
    const thread = { id: 'reopened', path: null, updatedAt: 1, turns };
    const before = new Checkpoints();
    for (const t of turns) {
      before.begin('reopened', t.id);
      before.keep('/', [{ path: `/no-such/${t.id}`, kind: { type: 'add' }, diff: '' }]);
    }
    const { d } = setup(false, () => Promise.resolve());
    d.threadId = 'reopened';
    const rpc = { request: async () => ({ thread }), close: () => undefined };
    d.rpc = rpc;
    const open = spyOn(CodexRpc, 'openQuiet').mockResolvedValue(rpc as unknown as CodexRpc);
    await d.loadHistory();
    open.mockRestore();
    expect(await d.pointBefore('b1')).toEqual({ prompt: 'b1', after: 'turn-a' });
    const files = async (id: string) => (await d.rewind(id, true)).filesChanged;
    expect(await files('b1')).toEqual(['/no-such/turn-b', '/no-such/turn-c']);
    // One that joined a running turn has no point of its own.
    await expect(d.pointBefore('b2')).rejects.toThrow('not saved yet');
    // What came after an earlier point is back already.
    d.goTo({ prompt: 'c1', after: 'turn-b' });
    expect(await files('b1')).toEqual(['/no-such/turn-b']);
  });
});

describe('a task session', () => {
  const resume = async (error: string) => {
    const lost: string[] = [];
    const { d } = setup(false, () => Promise.resolve());
    d.host.task = { lost: (why: string) => lost.push(why) };
    const rpc = {
      request: async (method: string) => {
        if (method === 'thread/resume') throw new Error(error);
        return { account: {} };
      },
    };
    await expect(d.open(rpc, false)).rejects.toThrow(error);
    return lost;
  };
  it('says that its thread is gone, and not that the process ended', async () => {
    expect(await resume('no rollout found for thread id t1')).toEqual(['no rollout found for thread id t1']);
    expect(await resume('The codex process ended')).toEqual([]);
  });
});

describe('a chat with a worktree', () => {
  it('starts a turn that may write in the worktree, and makes none for a turn that only reads', async () => {
    const { d, calls } = setup(false, () => Promise.resolve());
    d.turnId = null;
    const tree = {
      dir: undefined,
      folder: undefined as string | undefined,
      linked: ['/r/.mekk'],
      ensure: async () => '',
    };
    tree.ensure = async () => (tree.folder = '/private/tmp');
    d.host.tree = tree;
    d.host.state.session.permissionMode = 'readOnly';
    await d.deliver('what is this', false);
    d.host.state.session.permissionMode = 'auto';
    await d.deliver('change it', false);
    expect(calls.map((c) => c.params.cwd)).toEqual(['/tmp', '/private/tmp']);
  });
});

describe('a refusal with a note', () => {
  it('declines, then steers the running turn with the note', async () => {
    const { d, calls } = setup(true, () => Promise.resolve({}));
    d.start = () => undefined;
    d.titled = true;
    d.stream = { files: new Map() };
    const decide = (decision: object) => {
      d.host.ask = async () => decision;
      return d.onRequest('item/commandExecution/requestApproval', { itemId: 'i', command: 'npm install' });
    };
    expect(await decide({ behavior: 'deny', message: 'no' })).toEqual({ decision: 'decline' });
    await d.queue;
    expect(calls).toEqual([]);
    const message = 'The user declined this and wrote: Use pnpm';
    expect(await decide({ behavior: 'deny', message, note: 'Use pnpm' })).toEqual({ decision: 'decline' });
    await d.queue;
    expect(calls.map((c) => c.method)).toEqual(['turn/steer']);
    expect(JSON.stringify(calls[0].params.input)).toContain(message);
  });
});

describe('unattended', () => {
  it('starts the thread with the job profile and keeps it on every turn', async () => {
    const { d, calls } = setup(false, () => Promise.resolve());
    d.unattended = true;
    d.start = () => undefined;
    d.rpc.request = async (method: string, params: any) => {
      calls.push({ method, params });
      return method === 'turn/start' ? { turn: { id: 'turn2' } } : { thread: { id: 't2' }, model: 'gpt-5' };
    };
    d.host.setSession = () => undefined;
    d.clear();
    await d.queue;
    await d.deliver('hi', false);
    const [start, turn] = calls;
    expect(start.params).toMatchObject({
      approvalPolicy: 'never',
      config: { default_permissions: 'avjob', 'mcp_servers.agentview': { default_tools_approval_mode: 'approve' } },
    });
    expect(start.params.config['permissions.avjob'].filesystem).toMatchObject({
      ':root': 'read',
      ':workspace_roots': 'write',
      ':tmpdir': 'write',
    });
    expect(start.params.sandbox).toBeUndefined();
    expect(turn.method).toBe('turn/start');
    expect(turn.params.approvalPolicy).toBe('never');
    expect(turn.params.sandboxPolicy).toBeUndefined();
  });
});

describe('token usage', () => {
  const resetDb = () => {
    closeStore();
    for (const f of ['usage.db', 'usage.db-wal', 'usage.db-shm']) rmSync(path.join(STATE_DIR, f), { force: true });
  };
  it('records one codex calls row per turn from the last usage, once per request', () => {
    resetDb();
    const lines = readFileSync(new URL('./fixtures/turn.jsonl', import.meta.url), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { method: string; params: any });
    const noop = () => undefined;
    const host: any = {
      cwd: '/tmp/proj',
      state: { session: { running: true, permissionMode: 'default', model: 'gpt-5.1-codex' } },
      pushEvent: noop,
      emit: noop,
      system: noop,
      setSession: noop,
      turnResult: noop,
      compacted: noop,
      noteFile: noop,
      captureEdit: noop,
      limit: noop,
    };
    const d: any = new CodexDriver(host);
    for (const l of lines) {
      d.onNotification(l.method, l.params);
      if (l.method === 'thread/tokenUsage/updated') d.onNotification(l.method, l.params);
    }
    expect(callsSince('codex', 0)).toMatchObject([
      {
        id: 'codex:turn1',
        account: 'codex',
        provider: 'codex',
        chat: 't1',
        model: 'gpt-5.1-codex',
        input: 400,
        cacheRead: 600,
        cacheWrite: 40,
        output: 234,
        reasoning: 120,
        guessed: false,
      },
    ]);
    resetDb();
  });
});

describe('process ending while a request waits for it', () => {
  function ended() {
    const { d, results } = setup(false, () => Promise.resolve());
    d.start = () => undefined;
    d.ready = Promise.resolve().then(() => {
      d.rpc = null;
    });
    return { d, results };
  }

  it('says the process ended instead of reading a property of null', async () => {
    for (const method of ['mcpStatus', 'reconnectMcp', 'toggleMcp', 'loginMcp']) {
      await expect(ended().d[method]('x', true)).rejects.toThrow('The codex process ended');
    }
    expect(await ended().d.addMcp('x', {})).toEqual({ error: 'The codex process ended' });
  });
});
