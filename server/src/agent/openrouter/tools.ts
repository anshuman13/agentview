import { z } from 'zod';
import type { AgentHost } from '../types.js';
import { statusTool } from '../tools/status.js';
import { TASK_TOOLS } from '../tools/task.js';
import { mcpReply } from '../tools/mcp.js';
import type { RouterTools } from './turn.js';
import { gitCommit, workspace } from './workspace.js';

const file_path = z
  .string()
  .max(512)
  .regex(
    /^(\.(?:mekk|agentview)\/specs\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.md|[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*)$/,
  )
  .refine((p) => !/(secret|credential|password|token|^env$|id_rsa|id_ed25519|\.(env|pem|key|p12|pfx)$)/i.test(p));
const read = z.strictObject({ file_path });
const edit = read.extend({ old_string: z.string().min(1).max(16000), new_string: z.string().max(16000) });
const grep = read.extend({ pattern: z.string().min(1).max(256) });
const shell = z.strictObject({
  command: z
    .string()
    .max(520)
    .regex(/^(pwd|wc -l [^\s]+)$/),
});
const commit = z.strictObject({ message: z.string().regex(/^\w[\w ,.:()'-]{0,49}$/) });
const status = z.strictObject(statusTool.schema).omit({ agent: true });
const mcpName = 'mcp__workspace__read';
const OWN = 'mcp__agentview__';
const WRITES = new Set(['Edit', 'Commit']);
const SPEC_EDIT = /"file_path"\s*:\s*"\.(?:mekk|agentview)\//;
const failed = (text: string) => ({ text, isError: true });
const success = (text: string) => ({ text, isError: false });

function toolPath(name: string, input: Record<string, string>) {
  if (name === 'Commit') return '';
  if (name !== 'Bash') return input.file_path;
  return input.command === 'pwd' ? '' : file_path.parse(input.command.slice(6));
}
export function routerTools(host: AgentHost, deadline = 60000): RouterTools {
  const cwd = host.cwd;
  let at = '';
  let runAt: ReturnType<typeof workspace> | undefined;
  const folder = () => host.tree?.folder ?? cwd;
  // The chat's worktree once it has one; specs stay in the main checkout.
  const run: ReturnType<typeof workspace> = (op, path, ...rest) => {
    const shared = host.tree && /^\.(?:mekk|agentview)\//.test(path) && host.tree.linked.length;
    if (shared && host.tree) return workspace(host.tree.repo)(op, path, ...rest);
    if (!runAt || at !== folder()) {
      at = folder();
      runAt = workspace(at);
    }
    return runAt(op, path, ...rest);
  };
  async function configured(signal: AbortSignal) {
    try {
      const config = JSON.parse(await run('read', '.mcp.json', signal));
      return z.strictObject({ command: z.literal('agentview-workspace') }).safeParse(config.mcpServers?.workspace)
        .success;
    } catch {
      return false;
    }
  }
  const definitions = new Map<string, z.ZodType>([
    ['Read', read],
    ['Grep', grep],
    ['Edit', edit],
    ['Bash', shell],
    ['Commit', commit],
    ['mcp__agentview__set_status', status],
    ...(host.task ? TASK_TOOLS : []).map((t): [string, z.ZodType] => [`${OWN}${t.name}`, z.strictObject(t.schema)]),
  ]);
  const schemas: RouterTools['schemas'] = [];
  function expose(name: string, schema: z.ZodType) {
    schemas.push({ type: 'function', function: { name, parameters: z.toJSONSchema(schema, { io: 'input' }) } });
  }
  for (const [name, schema] of definitions) expose(name, schema);
  async function mcpRead(id: string, input: Record<string, string>, signal: AbortSignal) {
    if (!(await configured(signal))) return failed('MCP server unavailable');
    const response = (await mcpReply(
      { id, method: 'tools/call', params: { name: 'read', arguments: input } },
      [],
      async (_, args) => run('read', read.parse(args).file_path, signal),
    )) as { result: { content: { text: string }[]; isError?: boolean } };
    if (response.result.isError) return failed('MCP read failed');
    return success(response.result.content[0].text);
  }
  async function approved(
    name: string,
    input: Record<string, string>,
    signal: AbortSignal,
    chatId: string,
    id: string,
  ) {
    const writing = name === 'Edit';
    const { permissionMode: mode } = host.state.session;
    const path = toolPath(name, input);

    if (!mode || !['auto', 'default', 'acceptEdits'].includes(mode)) return failed('Permission denied');
    const stamp = writing ? JSON.parse(await run('snapshot', path, signal)) : null;
    signal.throwIfAborted();
    const decision = await host.ask(name, structuredClone(input), {
      signal,
      defaultToNo: true,
      suppressAlwaysAllowRule: true,
    });
    signal.throwIfAborted();
    if (decision.behavior === 'deny' && decision.note) return failed(decision.message);
    if (
      decision.behavior !== 'allow' ||
      JSON.stringify(decision.updatedInput) !== JSON.stringify(input) ||
      host.cwd !== cwd ||
      host.state.session.sessionId !== chatId ||
      host.state.session.permissionMode !== mode
    )
      return failed('Permission denied');
    return perform(name, input, signal, id, path, stamp);
  }
  async function perform(
    name: string,
    input: Record<string, string>,
    signal: AbortSignal,
    id: string,
    path: string,
    stamp: unknown,
  ) {
    if (name === 'Edit')
      return success(
        await run('edit', path, signal, { stamp, old_string: input.old_string, new_string: input.new_string }),
      );
    if (name === 'Commit') return success(await gitCommit(folder(), input.message, signal));
    if (name === 'Bash') return success(await run(path ? 'lines' : 'pwd', path, signal));
    return mcpRead(id, input, signal);
  }
  async function dispatch(name: string, input: Record<string, string>, signal: AbortSignal, id: string) {
    const { sessionId: chatId } = host.state.session;
    if (!chatId || host.cwd !== cwd) return failed('Invalid session');
    if (name === 'mcp__agentview__set_status')
      return success(await statusTool.handler(status.parse(input), { host, cwd, chatId, provider: 'openrouter' }));
    const task = host.task && TASK_TOOLS.find((t) => name === `${OWN}${t.name}`);
    if (task) return success(await task.handler(input, { host, cwd, chatId, provider: 'openrouter' }));
    if (name === 'Read' || name === 'Grep')
      return success(
        await run(name === 'Grep' ? 'search' : 'read', input.file_path, signal, { pattern: input.pattern }),
      );
    return await approved(name, input, signal, chatId, id);
  }
  return {
    schemas,
    async prepare(signal) {
      if (await configured(signal)) {
        if (!definitions.has(mcpName)) {
          definitions.set(mcpName, read);
          expose(mcpName, read);
        }
      } else if (definitions.delete(mcpName)) schemas.pop();
    },
    async run(call, parent) {
      // Before the deadline starts, since a big repo's worktree can take longer.
      if (WRITES.has(call.function.name) && !SPEC_EDIT.test(call.function.arguments)) await host.tree?.ensure();
      const signal = AbortSignal.any([parent, AbortSignal.timeout(deadline)]);
      try {
        signal.throwIfAborted();
        const name = call.function.name;
        const parsed = definitions.get(name)?.safeParse(JSON.parse(call.function.arguments));
        if (!parsed?.success) return failed('Invalid tool or arguments');
        const input = parsed.data as Record<string, string>;
        return await dispatch(name, input, signal, call.id);
      } catch {
        return failed(signal.aborted ? 'Tool stopped or timed out' : 'Tool failed or path denied');
      }
    },
  };
}
