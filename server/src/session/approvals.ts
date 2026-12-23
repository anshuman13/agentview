import { randomUUID } from 'node:crypto';
import type { PendingRequest, ServerMessage, ServerState } from '../../../shared/protocol.js';
import type { AskOptions, PermissionDecision } from '../agent/types.js';
import { UNANSWERED_MINUTES } from '../../../shared/build/build.js';
import { after } from './wakeups.js';

type QuestionList = Extract<PendingRequest, { kind: 'question' }>['questions'];
type Waiting = {
  resolve: (r: PermissionDecision) => void;
  input: Record<string, unknown>;
  suggestions?: unknown[];
  timer: NodeJS.Timeout;
};

export function permissionTitle(toolName: string, input: Record<string, unknown>) {
  const s = (k: string) => (typeof input[k] === 'string' ? (input[k] as string).trim() : '');
  const file = (s('file_path') || s('notebook_path')).split('/').pop();
  switch (toolName) {
    case 'ExitPlanMode':
      return 'Approve the plan to start building';
    case 'Bash':
      return s('description') || 'Run a shell command';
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

export class Approvals {
  private waiting = new Map<string, Waiting>();
  // Requests of build tasks shown in this chat, each answered where its agent waits.
  private shared = new Map<string, Approvals>();

  constructor(
    private state: ServerState,
    private emit: (m: ServerMessage) => void,
    // Called when nobody answered in time: why the request is refused, or null to keep waiting.
    private unanswered: (req: PendingRequest) => string | null = () => null,
  ) {}

  ask(toolName: string, input: Record<string, unknown>, opts: AskOptions): Promise<PermissionDecision> {
    // A turn stopped just before this call never fires 'abort' again, so the card would stay up.
    if (opts.signal.aborted) return Promise.resolve({ behavior: 'deny', message: 'aborted' });
    const id = randomUUID();
    const req: PendingRequest =
      toolName === 'AskUserQuestion'
        ? { id, kind: 'question', questions: (input as { questions?: QuestionList }).questions ?? [] }
        : {
            id,
            kind: 'permission',
            toolName,
            title: (toolName !== 'ExitPlanMode' && opts.title) || permissionTitle(toolName, input),
            detail: opts.description || opts.decisionReason || undefined,
            input,
            canAlwaysAllow: Boolean(opts.suggestions?.length) && !opts.suppressAlwaysAllowRule,
            confirmFirst: opts.defaultToNo || undefined,
          };

    this.state.pending.push(req);
    this.emit({ type: 'pending', request: req });

    return new Promise<PermissionDecision>((resolve) => {
      const timer = after(Date.now() + UNANSWERED_MINUTES * 60_000, () => {
        const message = this.waiting.has(id) && this.unanswered(req);
        if (message) this.finish(id)?.resolve({ behavior: 'deny', message });
      });
      timer.unref();
      this.waiting.set(id, { resolve, input, suggestions: opts.suggestions, timer });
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
    if (this.shared.has(req.id)) return;
    this.shared.set(req.id, from);
    this.state.pending.push(req);
    this.emit({ type: 'pending', request: req });
  }

  unshare(id: string) {
    if (this.shared.delete(id)) this.drop(id);
  }

  answerQuestion(id: string, answers: Record<string, string>) {
    this.shared.get(id)?.answerQuestion(id, answers);
    const w = this.finish(id);
    w?.resolve({ behavior: 'allow', updatedInput: { ...w.input, answers } });
  }

  answerPermission(id: string, allow: boolean, always?: boolean, note = '') {
    this.shared.get(id)?.answerPermission(id, allow, always, note);
    const w = this.finish(id);
    if (!w) return;
    const said = note.trim();
    if (!allow && said)
      w.resolve({ behavior: 'deny', message: `The user declined this and wrote: ${said}`, note: said });
    else if (!allow) w.resolve({ behavior: 'deny', message: 'User denied this action in the Mekk UI.' });
    else
      w.resolve({ behavior: 'allow', updatedInput: w.input, updatedPermissions: always ? w.suggestions : undefined });
  }

  denyAll(message = 'Session closed') {
    for (const id of [...this.waiting.keys()]) this.finish(id)?.resolve({ behavior: 'deny', message });
  }

  private finish(id: string) {
    const w = this.waiting.get(id);
    if (!w) return;
    clearTimeout(w.timer);
    this.waiting.delete(id);
    this.drop(id);
    return w;
  }

  private drop(id: string) {
    this.state.pending = this.state.pending.filter((p) => p.id !== id);
    this.emit({ type: 'resolved', id });
  }
}
