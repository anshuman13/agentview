import { randomUUID } from 'node:crypto';
import { askQuestion } from '../../../shared/chat/ask.js';
import type { PendingRequest, ServerMessage, ServerState } from '../../../shared/protocol.js';
import type { AskOptions, PermissionDecision } from '../agent/types.js';
import { cantUndo } from './cantUndo.js';
import { asksOf, laterStore } from './later.js';

type QuestionList = Extract<PendingRequest, { kind: 'question' }>['questions'];
type Waiting = {
  resolve: (r: PermissionDecision) => void;
  input: Record<string, unknown>;
  suggestions?: unknown[];
};

// What it wants to do, in words. Null for a shell command nobody described: the command says it.
function whatOf(toolName: string, input: Record<string, unknown>) {
  const s = (k: string) => (typeof input[k] === 'string' ? (input[k] as string).trim() : '');
  const file = (s('file_path') || s('notebook_path')).split('/').pop();
  switch (toolName) {
    case 'Bash':
      return s('description') || null;
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return file ? `Edit ${file}` : 'Edit a file';
    case 'Write':
      return file ? `Write ${file}` : 'Write a file';
    case 'Read':
      return file ? `Read ${file}` : 'Read a file';
    case 'WebSearch':
      return s('query') ? `Search the web for "${s('query')}"` : 'Search the web';
    case 'WebFetch':
      try {
        return `Fetch a page from ${new URL(s('url')).hostname}`;
      } catch {
        return 'Fetch a web page';
      }
  }
  if (toolName.startsWith('mcp__')) {
    const [, server, tool = ''] = toolName.split('__');
    return `Use ${tool.replace(/_/g, ' ')} from ${server}`;
  }
  return `Use ${toolName}`;
}

function asking(toolName: string, input: Record<string, unknown>, opts: AskOptions) {
  const why = opts.description || opts.decisionReason;
  if (toolName === 'ExitPlanMode') return { title: 'Start with this plan?', detail: why || undefined };
  // The agent's title for a command asks the same question in other words.
  const what = (toolName !== 'Bash' && opts.title) || whatOf(toolName, input);
  const detail = [...new Set([what, why])].filter(Boolean).join('\n');
  return { title: askQuestion(input), detail: detail || undefined };
}

export class Approvals {
  private waiting = new Map<string, Waiting>();
  // Requests of build tasks shown in this chat, each answered where its agent waits.
  private shared = new Map<string, Approvals>();

  // When the build of this session starts nothing new any more.
  deadline: () => number | undefined = () => undefined;
  // How the chat goes on after a plan: whether it changed files without asking before, and what sets it.
  changes: () => boolean = () => false;
  goOn: (changes: boolean) => Promise<unknown> = () => Promise.resolve();
  // The plan starts without a word on that.
  planDone: () => void = () => undefined;

  constructor(
    private state: ServerState,
    private emit: (m: ServerMessage) => void,
    private putOff = laterStore,
  ) {}

  // Waits for your answer without a limit, in a build too. Only you allow it.
  ask(toolName: string, input: Record<string, unknown>, opts: AskOptions): Promise<PermissionDecision> {
    // A turn stopped just before this call never fires 'abort' again, so the card would stay up.
    if (opts.signal.aborted) return Promise.resolve({ behavior: 'deny', message: 'aborted' });
    const id = randomUUID();
    const danger = typeof input.command === 'string' ? cantUndo(input.command) : undefined;
    const req: PendingRequest =
      toolName === 'AskUserQuestion'
        ? { id, kind: 'question', questions: (input as { questions?: QuestionList }).questions ?? [] }
        : {
            id,
            kind: 'permission',
            toolName,
            ...asking(toolName, input, opts),
            input,
            canAlwaysAllow: Boolean(opts.suggestions?.length) && !opts.suppressAlwaysAllowRule,
            // An app that does not know cantUndo yet leaves Allow out of its lists.
            confirmFirst: opts.defaultToNo || Boolean(danger) || undefined,
            cantUndo: danger,
            changes: toolName === 'ExitPlanMode' ? this.changes() : undefined,
          };

    const deadline = this.deadline();
    if (deadline) req.deadline = deadline;
    // You put it off before a restart, and it is asked again.
    if (!this.state.pending.some((p) => asksOf(p) === asksOf(req)))
      req.until = this.putOff.until(this.session, asksOf(req));
    this.state.pending.push(req);
    this.emit({ type: 'pending', request: req });

    return new Promise<PermissionDecision>((resolve) => {
      this.waiting.set(id, { resolve, input, suggestions: opts.suggestions });
      opts.signal.addEventListener(
        'abort',
        () => {
          this.finish(id);
          resolve({ behavior: 'deny', message: 'aborted' });
        },
        { once: true },
      );
    });
  }

  share(req: PendingRequest, from: Approvals) {
    if (this.shared.has(req.id)) {
      const old = this.state.pending.find((p) => p.id === req.id);
      if (old && old.until !== req.until) this.change(req);
      return;
    }
    this.shared.set(req.id, from);
    this.state.pending.push(req);
    this.emit({ type: 'pending', request: req });
  }

  // It is the request of a build task, not the chat's own.
  isShared = (id: string) => this.shared.has(id);

  unshare(id: string) {
    if (this.shared.delete(id)) this.drop(id);
  }

  // Quiet everywhere until then. The one of a build task is put off where its agent waits, which tells the chat.
  later(id: string, until: number): void {
    const from = this.shared.get(id);
    if (from) {
      from.later(id, until);
      return;
    }
    const req = this.state.pending.find((p) => p.id === id);
    if (!req) throw new Error('It is already answered');
    if (!(until > Date.now())) throw new Error('This time has passed');
    const deadline = this.deadline();
    if (deadline && deadline > Date.now() && until > deadline) throw new Error('The build stops before then');
    this.putOff.set(this.session, asksOf(req), until);
    this.change({ ...req, until });
  }

  // Asks again what you put off until now or before. A request of a build task comes back where its agent waits.
  wake(now = Date.now()) {
    for (const req of this.state.pending) {
      if (!req.until || req.until > now || this.shared.has(req.id)) continue;
      this.putOff.set(this.session, asksOf(req), undefined, now);
      this.change({ ...req, until: undefined });
    }
  }

  private get session() {
    return this.state.session?.sessionId ?? '';
  }

  // It keeps its place.
  private change(req: PendingRequest) {
    this.state.pending = this.state.pending.map((p) => (p.id === req.id ? req : p));
    this.emit({ type: 'pending', request: req });
  }

  answerQuestion(id: string, answers: Record<string, string>) {
    this.shared.get(id)?.answerQuestion(id, answers);
    const w = this.finish(id);
    w?.resolve({ behavior: 'allow', updatedInput: { ...w.input, answers } });
  }

  // One that can't be undone is allowed only where it was read, never from a list or a notification.
  // changes: how it goes on after a plan, which is set before it starts.
  answerPermission(id: string, allow: boolean, always?: boolean, note = '', read = false, changes?: boolean) {
    const req = this.state.pending.find((p) => p.id === id);
    if (allow && !read && req?.kind === 'permission' && req.confirmFirst)
      throw new Error('Open the chat and read it to the end first');
    this.shared.get(id)?.answerPermission(id, allow, always, note, read, changes);
    const w = this.finish(id);
    if (!w) return;
    const said = note.trim();
    if (!allow && said)
      w.resolve({ behavior: 'deny', message: `The user declined this and wrote: ${said}`, note: said });
    else if (!allow) w.resolve({ behavior: 'deny', message: 'User denied this action in the Mekk UI.' });
    else {
      const start = () =>
        w.resolve({ behavior: 'allow', updatedInput: w.input, updatedPermissions: always ? w.suggestions : undefined });
      if (req?.kind !== 'permission' || req.toolName !== 'ExitPlanMode') return start();
      if (changes === undefined) {
        this.planDone();
        return start();
      }
      // Never starts another way than you chose.
      this.goOn(changes).then(start, () =>
        w.resolve({ behavior: 'deny', message: 'Mekk could not set how to go on. Ask again to start with this plan.' }),
      );
    }
  }

  denyAll(message = 'Session closed') {
    for (const id of [...this.waiting.keys()]) this.finish(id)?.resolve({ behavior: 'deny', message });
  }

  private finish(id: string) {
    const w = this.waiting.get(id);
    if (!w) return;
    this.waiting.delete(id);
    const req = this.state.pending.find((p) => p.id === id);
    if (req?.until) this.putOff.set(this.session, asksOf(req), undefined);
    this.drop(id);
    return w;
  }

  private drop(id: string) {
    this.state.pending = this.state.pending.filter((p) => p.id !== id);
    this.emit({ type: 'resolved', id });
  }
}
