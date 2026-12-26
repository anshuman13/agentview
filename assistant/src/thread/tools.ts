import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import type { Profile } from '../core/db.js';
import { READ_TOOLS as SLACK } from '../slack/run.js';

const MAIL = ['search_threads', 'get_thread'].map((t) => `mcp__claude_ai_Gmail__${t}`);
const CALENDAR = ['list_events', 'get_event', 'list_calendars'].map((t) => `mcp__claude_ai_Google_Calendar__${t}`);
const LINEAR = ['get_issue', 'list_issues', 'list_comments'].flatMap((t) => [
  `mcp__claude_ai_Linear__${t}`,
  `mcp__linear__${t}`,
]);
const LOCAL = [
  'search',
  'list',
  'read',
  'name_sources',
  'start_job',
  'propose_routine',
  'offer_session',
  'tell_me',
].map((t) => `mcp__codex__${t}`);

// Every tool an answer may use, all of them read only. A tool that is not named here is refused.
export const ALLOWED: Record<Profile, string[]> = {
  work: [...LOCAL, ...SLACK, ...MAIL, ...CALENDAR, ...LINEAR],
  personal: [...LOCAL, ...MAIL, ...CALENDAR, 'WebSearch'],
};

export const guard =
  (profile: Profile, allowed = ALLOWED): CanUseTool =>
  async (name, input) =>
    allowed[profile].includes(name)
      ? { behavior: 'allow', updatedInput: input }
      : { behavior: 'deny', message: 'You can only read, with the tools you were given.' };

// The connectors of the account that no allowed tool comes from, such as the broker's, so the model never sees them.
export function otherServers(profile: Profile, servers: string[]) {
  const used = new Set(ALLOWED[profile].map((t) => t.split('__')[1]));
  return servers.filter((s) => !used.has(s)).map((s) => `mcp__${s}`);
}

const PLACES: [string, string][] = [
  ['mcp__claude_ai_Slack__', 'Looking in Slack…'],
  ['mcp__claude_ai_Gmail__', 'Looking in your mail…'],
  ['mcp__claude_ai_Google_Calendar__', 'Looking in your calendar…'],
  ['mcp__claude_ai_Linear__', 'Looking in Linear…'],
  ['mcp__linear__', 'Looking in Linear…'],
  ['WebSearch', 'Searching the web…'],
];
const KINDS: Record<string, string> = {
  open_tasks: 'tasks',
  done_tasks: 'tasks',
  what_waits: 'tasks',
  task: 'tasks',
  meetings: 'meetings',
  meeting: 'meetings',
  page: 'Library',
};

export function stepOf(name: string, input: unknown): string | null {
  if (name === 'mcp__codex__search') return 'Looking in your tasks, meetings and Library…';
  if (name === 'mcp__codex__list' || name === 'mcp__codex__read') {
    const { what, type } = (input ?? {}) as { what?: string; type?: string };
    const place = KINDS[what ?? type ?? ''];
    return place ? `Looking in your ${place}…` : null;
  }
  return PLACES.find(([prefix]) => name.startsWith(prefix))?.[1] ?? null;
}
