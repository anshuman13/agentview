import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AgentEvent, ChatEvent, ChatRun } from '../../../../../shared/protocol.js';
import { hasEnded, helperTask } from '../../../../../shared/build/flow.js';
import { boxes } from '../../../../../shared/build/specTasks.js';
import { EDIT_TOOLS } from '../../../agent/steps.js';
import type { AgentSession } from '../../session.js';

type ToolUse = Extract<ChatEvent, { kind: 'tool_use' }>;

const HEREDOC = /(<<-?\s*(['"]?)(\w+)\2[^\n]*)\n[\s\S]*?\n\s*\3(?=\n|$)/g;
const CHECK =
  /(?:^|[\s/])(?:gradlew|check\.sh)(?=\s|$)|\b(?:bun|npm|pnpm|yarn|cargo|go|deno|make|gradle)(?:\s+(?:run|--cwd\s+\S+|-\S+))*\s+(?:test|check|verify|clippy|lint|typecheck)\b|\b(?:pytest|vitest|jest|tsc)\b/;
// Commands that only name a check, such as `cat check.sh`.
const NAMES_IT = /^(?:cat|ls|cd|grep|rg|pgrep|pkill|sed|awk|head|tail|wc|echo|find|git|chmod)\b|^\w+=\S*$|\s--list\b/;
// Agents change files in the shell as often as with the edit tools.
const WRITES =
  /\bsed\s+(?:-\S+\s+)*-\w*i|\bperl\s+(?:-\S+\s+)*-\w*i|(?<!stdout)\.write\(|\.write_text\(|\bwriteFile|\bcat\s[^\n|;&]*(?<!\d)>{1,2}\s*(?![&>]|\/dev\/)\S|\bgit\s+(?:add|commit|apply|mv|rm)\b/;
const MERGE = /\bgit(?:\s+-[Cc]\s+\S+|\s+--\S+)*\s+(?:cherry-pick|merge)(?=\s)(?![^\n;&|]*\s--(?:abort|quit)\b)/;
const HASH = /\b[0-9a-f]{7,40}\b/g;
// The folder `worktrees/agent-1a2b` and its branch `worktree-agent-1a2b`.
const WORKTREE = /\bworktrees?[-/]([\w-]+)/g;
// What git says after a commit: "[branch 1a2b3c4] Subject".
const COMMITTED = /^\[[^\]\n]* [0-9a-f]{7,40}\]/gm;

const commandOf = (e: ToolUse) => (typeof e.input.command === 'string' ? e.input.command : '');
const changesFile = (e: ToolUse) => EDIT_TOOLS.includes(e.name) || WRITES.test(commandOf(e));

export const runsCheck = (command: string) =>
  command
    .replace(HEREDOC, '$1')
    .split(/\n|;|&&|\|\|?/)
    .map((c) => c.trim().replace(/^(?:(?:do|then|if|while|until|!|\(|\{)\s+)+/, ''))
    .some((c) => CHECK.test(c) && !NAMES_IT.test(c));

const namesIn = (text: string) => ({
  hashes: text.match(HASH) ?? [],
  worktrees: [...text.matchAll(WORKTREE)].map((m) => m[1]),
});

// The step of each task a helper works on, from what the helper and the main agent do.
export class TaskSteps {
  constructor(
    private s: AgentSession,
    private changed: (run: ChatRun, steps: ChatRun['steps']) => void,
  ) {}

  private get run() {
    const run = this.s.runs.buildFor(this.s.id);
    return run?.spec ? run : undefined;
  }

  private set(run: ChatRun, tasks: number[], to: { helper?: string; step: 'build' | 'test' | 'evaluate' | 'merge' }) {
    const steps = { ...run.steps };
    for (const n of tasks) steps[n] = { ...steps[n], ...to };
    this.changed(run, steps);
  }

  agent(a: AgentEvent) {
    const n = a.parent ? 0 : helperTask(a);
    const run = n ? this.run : undefined;
    if (!run) return;
    const now = run.steps?.[n];
    const own = now?.helper === a.toolUseId;
    if (a.status === 'running') {
      const newer = !own && a.startedAt > (this.s.agentOf(now?.helper ?? '')?.startedAt ?? 0);
      if (!now || hasEnded(now.step) || newer) this.set(run, [n], { helper: a.toolUseId, step: 'build' });
      return;
    }
    if (!own || hasEnded(now.step)) return;
    if (a.status === 'done') return this.set(run, [n], { step: 'evaluate' });
    const { [n]: _, ...rest } = run.steps ?? {};
    this.changed(run, rest);
  }

  tool(e: ToolUse) {
    const command = commandOf(e);
    if (!command) return;
    if (!e.parent) return this.merge(command.replace(HEREDOC, '$1'));
    const run = this.run;
    const on = Object.entries(run?.steps ?? {}).find(([, t]) => t.helper === e.parent && t.step === 'build');
    if (!run || !on || !runsCheck(command)) return;
    if (this.s.state.events.some((x) => x.kind === 'tool_use' && x.parent === e.parent && changesFile(x)))
      this.set(run, [Number(on[0])], { step: 'test' });
  }

  private merge(command: string) {
    const run = MERGE.test(command) ? this.run : undefined;
    if (!run?.steps) return;
    const named = this.named(run.steps, command);
    const ended = Object.keys(run.steps)
      .map(Number)
      .filter((n) => run.steps?.[n].step === 'evaluate');
    if (named.length) {
      const moved = ended.filter((n) => named.includes(n));
      if (moved.length) this.set(run, moved, { step: 'merge' });
      return;
    }
    const open = ended.length ? this.unticked(run, ended) : [];
    if (open.length === 1) this.set(run, open, { step: 'merge' });
  }

  // The tasks whose helper named a commit or worktree of the command. A name that several share, such as the commit they
  // started from, says nothing.
  private named(steps: NonNullable<ChatRun['steps']>, command: string) {
    const said = Object.entries(steps).map(([n, t]) => ({ n: Number(n), ...namesIn(this.reported(t.helper)) }));
    const { hashes, worktrees } = namesIn(command);
    const owners = [
      ...hashes.map((h) => said.filter((t) => t.hashes.some((x) => x.startsWith(h) || h.startsWith(x)))),
      ...worktrees.map((w) => said.filter((t) => t.worktrees.includes(w))),
    ];
    return owners.flatMap((o) => (o.length === 1 ? [o[0].n] : []));
  }

  private reported(helper: string) {
    return this.s.state.events
      .flatMap((e) => {
        if (e.kind !== 'tool_result') return [];
        if (e.toolUseId === helper) return [e.text];
        return e.parent === helper ? (e.text.match(COMMITTED) ?? []) : [];
      })
      .join('\n');
  }

  private unticked(run: ChatRun, tasks: number[]) {
    try {
      const open = boxes(readFileSync(path.resolve(this.s.cwd, run.spec ?? ''), 'utf8')).filter((t) => !t.done);
      return tasks.filter((n) => open.some((t) => t.n === n));
    } catch {
      return [];
    }
  }
}
