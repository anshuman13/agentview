import type { ChatEvent, FinalCheck } from '../../../../shared/protocol.js';
import { readFindings, readScreens } from '../../../../shared/build/recap.js';
import type { AgentSession } from '../session.js';

// Reads the final check of a build from what the chat recorded, not from what the agent says about it.

const SHELL = /^\S*\b(?:zsh|bash|sh) -l?c (['"]?)([\s\S]*)\1$/;
const plain = (command: string) => command.trim().replace(SHELL, '$2').trim();

// A pipe or an added command can hide the exit code, so only the command as the spec names it counts.
const runs = (e: ChatEvent, command: string): e is Extract<ChatEvent, { kind: 'tool_use' }> =>
  e.kind === 'tool_use' &&
  e.name === 'Bash' &&
  !e.parent &&
  typeof e.input.command === 'string' &&
  plain(e.input.command) === command;

function resultOf(s: AgentSession, events: ChatEvent[], command: string): FinalCheck['result'] | 'running' {
  const use = events.filter((e) => runs(e, command)).at(-1);
  if (!use) return 'none';
  const shell = s.state.session.shells?.find((t) => t.toolUseId === use.id);
  if (shell) {
    if (!shell.endedAt) return 'running';
    if (shell.stopped) return 'none';
    return shell.failed || shell.exitCode ? 'failed' : 'passed';
  }
  const result = events.filter((e) => e.kind === 'tool_result' && e.toolUseId === use.id).at(-1);
  if (result?.kind !== 'tool_result' || result.stopped || IN_BACKGROUND.test(result.text)) return 'none';
  return result.isError ? 'failed' : 'passed';
}

// The result of a background command nobody follows any more is not known.
const IN_BACKGROUND = /^Command (?:running in background|was \w+ backgrounded)|Output is being written to: /;

// Null while the command still runs: the agent is woken when it ends.
export function readCheck(s: AgentSession, since: number, command: string | undefined) {
  const events = s.state.events.filter((e) => e.at >= since);
  const result = command ? resultOf(s, events, command) : 'none';
  if (result === 'running') return null;
  const texts = events.flatMap((e) => (e.kind === 'assistant' && !e.parent ? [e.text] : []));
  return { result, findings: readFindings(texts), screens: readScreens(texts) };
}
