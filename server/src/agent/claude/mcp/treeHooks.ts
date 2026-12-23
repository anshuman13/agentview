import path from 'node:path';
import type { HookInput, HookJSONOutput } from '@anthropic-ai/claude-agent-sdk';
import type { ChatTree } from '../../../workspace/chatTree.js';
import { existsSync } from 'node:fs';
import { editedPath } from '../../steps.js';
import { readsOnly } from '../../readsOnly.js';
import { denyTool } from '../unattended.js';

const changed = (input: Record<string, unknown>): HookJSONOutput => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: input },
});
const shellWord = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

// Bringing the shared checkout up to finished work; git refuses it when that would touch the user's own changes.
const forwards = (command: string) =>
  /^git -C \S+ (merge|pull) --ff-only( [\w./-]+)*$/.test(command.trim()) && !/ -(?!C |-ff-only)/.test(command);

// Keeps a chat's writes out of the shared checkout. The first one makes the chat's worktree.
export async function treeEdit(input: HookInput, tree: ChatTree | null | undefined): Promise<HookJSONOutput | null> {
  if (!tree || input.hook_event_name !== 'PreToolUse') return null;
  const named = editedPath(input.tool_input);
  const file = named && path.resolve(input.cwd, named);
  if (!file || !tree.shared(file)) return null;
  const first = !tree.dir;
  const dir = await tree.ensure();
  if (!dir) return null;
  return denyTool(
    `This chat edits in its own git worktree, ${dir}. Read and edit ${tree.inTree(file, dir)} instead, and use that folder from now on.${first ? await tree.note() : ''}`,
  );
}

export async function treeBash(input: HookInput, tree: ChatTree | null | undefined): Promise<HookJSONOutput | null> {
  if (!tree || input.hook_event_name !== 'PreToolUse') return null;
  const given = (input.tool_input ?? {}) as { command?: string };
  const command = given.command ?? '';
  const reads = readsOnly(command);
  const here = tree.shared(input.cwd);
  const names = tree.names(command);
  if ((!here && !names) || (reads && !tree.dir) || (names && forwards(command))) return null;
  const dir = await tree.ensure();
  if (!dir) return null;
  if (names && !reads)
    return denyTool(
      `This command names the shared checkout. This chat works in its own git worktree, ${dir}: run it there, with that path or relative ones.`,
    );
  if (!here) return null;
  const at = tree.inTree(input.cwd, dir);
  return changed({ ...given, command: `cd ${shellWord(existsSync(at) ? at : dir)} && ${command}` });
}

// Once the worktree is there, a search of the chat's folder means the worktree.
export function treeSearch(input: HookInput, tree: ChatTree | null | undefined): HookJSONOutput {
  const dir = tree?.dir;
  if (!tree || !dir || input.hook_event_name !== 'PreToolUse') return {};
  const given = (input.tool_input ?? {}) as { path?: string };
  const from = path.resolve(input.cwd, given.path ?? '.');
  if (!tree.shared(from)) return {};
  const at = tree.inTree(from, dir);
  return existsSync(at) ? changed({ ...given, path: at }) : {};
}
