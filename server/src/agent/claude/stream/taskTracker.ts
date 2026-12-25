import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import type { BackgroundShell } from '../../../../../shared/protocol.js';
import { stays } from '../../../../../shared/chat/commands.js';
import type { AgentHost, RunningTask } from '../../types.js';
import type { SystemMessage } from './sdkTypes.js';
import { ENDED, usageOf } from '../tasks.js';
import { agentToolUse, continuedTurn, patchAgent, taskDone, taskToolUse } from './subagents.js';
import type { AgentIds } from '../sessions/transcript.js';

// The CLI's background tasks and subagents, and the tool calls they belong to.
export class TaskTracker {
  agents: AgentIds = new Map();
  private running = new Map<string, RunningTask>();
  private taskIds = new Map<string, string>();
  // Shell commands the CLI reported ended, until their notification says how.
  private endedShells = new Map<string, RunningTask>();
  // Where each background shell writes its output, from its tool result, read again every 2 s while it runs.
  private outputFiles = new Map<string, string>();
  private poll: ReturnType<typeof setInterval> | null = null;

  constructor(private host: AgentHost) {}

  get count() {
    return this.running.size;
  }

  list() {
    return [...this.running.values()];
  }

  // The commands the main agent waits for; one of a subagent does not hold up the chat.
  foreground() {
    return this.list().filter((t) => {
      const use = t.shell === false ? this.host.eventById(t.toolUseId) : undefined;
      return use?.kind === 'tool_use' && !use.parent;
    });
  }

  clear() {
    this.running.clear();
    this.endedShells.clear();
    this.outputFiles.clear();
    this.syncShells();
  }

  noteResult(toolUseId: string, text: string) {
    // A sentence follows, so the path ends in a full stop that is not part of it.
    const file = /Output is being written to: (\S+?)\.?(?:\s|$)/.exec(text)?.[1];
    if (!file) return;
    this.outputFiles.set(toolUseId, file);
    this.watchOutput();
  }

  private watchOutput() {
    const live = () => [...this.running.values()].filter((t) => t.shell && this.outputFiles.has(t.toolUseId));
    if (this.poll || !live().length) return;
    this.poll = setInterval(() => {
      const tasks = live();
      if (!tasks.length) {
        clearInterval(this.poll ?? undefined);
        this.poll = null;
        return;
      }
      for (const t of tasks) {
        const file = this.outputFiles.get(t.toolUseId);
        if (!file) continue;
        void outputTail(file).then((output) => this.setOutput(t.toolUseId, output, false));
        // The time counts, because the last lines can stay the same while a command goes on printing.
        void stat(file).then(
          (f) => (t.activeAt = f.mtimeMs),
          () => undefined,
        );
      }
    }, 2000);
  }

  private setOutput(toolUseId: string, output: string, ended: boolean) {
    const shells = this.host.state.session.shells ?? [];
    const shell = shells.find((t) => t.toolUseId === toolUseId && (ended || !t.endedAt));
    if (output && shell && shell.output !== output)
      this.host.setSession({ shells: shells.map((t) => (t === shell ? { ...t, output } : t)) });
  }

  // Background shell commands go to the clients with their command and start time, so they can show elapsed time and a Stop; finished ones stay until the user clears them.
  private syncShells(ended?: BackgroundShell) {
    const old = this.host.state.session.shells ?? [];
    const running: BackgroundShell[] = [...this.running.values()]
      .filter((t) => t.shell && t.toolUseId)
      .map((t) => {
        const command = this.commandOf(t.toolUseId);
        const output = old.find((o) => o.toolUseId === t.toolUseId)?.output;
        return {
          toolUseId: t.toolUseId,
          label: t.description,
          startedAt: t.startedAt ?? Date.now(),
          ...(command && { command }),
          ...(output && { output }),
          ...(command && stays(command) && { stays: true as const }),
        };
      });
    const finished = old.filter((t) => t.endedAt && t.toolUseId !== ended?.toolUseId);
    const shells = [...running, ...(ended ? [ended] : []), ...finished];
    if (shells.length || old.length) this.host.setSession({ shells });
  }

  private shellEnded(task: RunningTask, status: string, outputFile?: string, summary?: string) {
    if (!task.shell || !task.toolUseId) return this.syncShells();
    const prev = this.host.state.session.shells?.find((t) => t.toolUseId === task.toolUseId && t.endedAt);
    const command = this.commandOf(task.toolUseId);
    const code = summary?.match(/exit code (\d+)/)?.[1];
    const exitCode = code !== undefined ? Number(code) : prev?.exitCode;
    const ended: BackgroundShell = {
      toolUseId: task.toolUseId,
      label: task.description,
      startedAt: task.startedAt ?? Date.now(),
      endedAt: prev?.endedAt ?? Date.now(),
      ...(command && { command }),
      ...((status === 'failed' || prev?.failed) && { failed: true }),
      ...((ENDED[status] === 'stopped' || prev?.stopped) && { stopped: true }),
      ...(exitCode !== undefined && { exitCode }),
    };
    this.syncShells(ended);
    const file = outputFile ?? this.outputFiles.get(task.toolUseId);
    if (file) void outputTail(file).then((output) => this.setOutput(task.toolUseId, output, true));
  }

  private commandOf(toolUseId: string) {
    const use = this.host.eventById(toolUseId);
    return use?.kind === 'tool_use' && typeof use.input.command === 'string' ? use.input.command : undefined;
  }

  isRunning(taskId: string) {
    return this.running.has(taskId);
  }

  taskIdOf(toolUseId: string) {
    return this.taskIds.get(toolUseId) ?? [...this.agents].find(([, t]) => t === toolUseId)?.[0];
  }

  progress(msg: Extract<SystemMessage, { subtype: 'task_progress' }>) {
    if (msg.tool_use_id)
      patchAgent(this.host, agentToolUse(this.host, msg.tool_use_id), (a) => ({
        usage: usageOf(msg.usage),
        progress: msg.summary || a.progress,
      }));
  }

  started(msg: Extract<SystemMessage, { subtype: 'task_started' }>) {
    const toolUseId = msg.tool_use_id && agentToolUse(this.host, msg.tool_use_id);
    const call = toolUseId ? this.host.eventById(toolUseId) : undefined;
    const use = call?.kind === 'tool_use' ? call : undefined;
    const shell = msg.task_type === 'local_bash' && Boolean(msg.is_backgrounded);
    this.running.set(msg.task_id, {
      toolUseId: toolUseId || '',
      tool: use?.name ?? msg.task_type ?? 'task',
      description: msg.description || use?.summary || '',
      startedAt: Date.now(),
      ...(msg.task_type === 'local_bash' && { shell }),
    });
    if (shell) {
      this.syncShells();
      this.watchOutput();
    }
    if (!toolUseId) return;
    this.taskIds.set(toolUseId, msg.task_id);
    this.host.adopt(toolUseId);
    patchAgent(this.host, toolUseId, (a) => ({
      status: 'running',
      background: msg.is_backgrounded ?? a.background,
      prompt: msg.prompt || a.prompt,
      subagentType: msg.subagent_type || a.subagentType,
      ...(a.status !== 'running' && { startedAt: Date.now(), endedAt: null }),
    }));
  }

  updated(msg: Extract<SystemMessage, { subtype: 'task_updated' }>) {
    const task = this.running.get(msg.task_id);
    if (task?.shell === false && msg.patch.is_backgrounded) {
      task.shell = true;
      this.watchOutput();
    }
    if (msg.patch.status && !['pending', 'running', 'paused'].includes(msg.patch.status)) {
      this.running.delete(msg.task_id);
      if (task?.shell !== undefined) {
        this.endedShells.set(msg.task_id, task);
        this.shellEnded(task, msg.patch.status);
      }
    } else if (task?.shell !== undefined) this.syncShells();
    const toolUseId = taskToolUse(this.taskIds, this.agents, msg.task_id);
    const { status, end_time, is_backgrounded } = msg.patch;
    if (toolUseId)
      patchAgent(this.host, toolUseId, () => ({
        ...(status && ENDED[status] && { status: ENDED[status], endedAt: end_time ?? Date.now() }),
        ...(is_backgrounded !== undefined && { background: is_backgrounded }),
      }));
  }

  notified(msg: Extract<SystemMessage, { subtype: 'task_notification' }>) {
    const task = this.running.get(msg.task_id) ?? this.endedShells.get(msg.task_id);
    this.running.delete(msg.task_id);
    this.endedShells.delete(msg.task_id);
    const toolUseId = msg.tool_use_id
      ? agentToolUse(this.host, msg.tool_use_id)
      : taskToolUse(this.taskIds, this.agents, msg.task_id);
    if (task?.shell !== undefined) this.shellEnded(task, msg.status, msg.output_file, msg.summary);
    if (task) this.outputFiles.delete(task.toolUseId);
    if (!toolUseId) return;
    // A stopped shell command gets no turn of its own: mark its step stopped and say so in the transcript.
    if (task?.shell !== undefined && msg.status === 'stopped')
      return this.shellStopped(toolUseId, msg.summary || task.description);
    // The CLI writes the report to the transcript before it streams; without this the watcher takes it for another process and restarts the CLI.
    continuedTurn(this.host);
    const usage = msg.usage && usageOf(msg.usage);
    patchAgent(this.host, toolUseId, (a) => ({
      status: ENDED[msg.status],
      endedAt: a.status === 'running' ? Date.now() : (a.endedAt ?? Date.now()),
      usage: usage || a.usage,
    }));
    taskDone(this.host, this.agents, toolUseId, msg.task_id, msg.status, msg.summary);
  }

  private shellStopped(toolUseId: string, label: string) {
    this.host.pushEvent({
      id: randomUUID(),
      kind: 'tool_result',
      toolUseId,
      text: 'Stopped',
      isError: false,
      at: Date.now(),
      stopped: true,
    });
    this.host.system(`Background task stopped · ${label}`);
  }
}

async function outputTail(path: string) {
  const file = Bun.file(path);
  const text = await file
    .slice(Math.max(0, file.size - 8192))
    .text()
    .catch(() => '');
  return text.split('\n').slice(-40).join('\n').trimEnd();
}
