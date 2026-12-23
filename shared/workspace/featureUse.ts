export type FeatureKind = 'page' | 'tab' | 'list' | 'palette' | 'sheet' | 'more' | 'action';
export type Feature = { id: string; label: string; kind: FeatureKind; hideable: boolean };
export type UseDays = Record<string, Record<string, number>>;
// The device a count came from; counts saved before devices were recorded read as unknown.
export type UseClient = 'phone' | 'web' | 'desktop';
export const CLIENTS: readonly UseClient[] = ['phone', 'web', 'desktop'];
export type ClientCounts = Partial<Record<UseClient | 'unknown', number>>;
// feature-use.json per day and feature: a plain number is an old count without a device.
export type StoredDays = Record<string, Record<string, number | ClientCounts>>;
export type UseClients = Record<string, Record<string, ClientCounts>>;

export const isClient = (v: unknown): v is UseClient => CLIENTS.includes(v as UseClient);
export const clientCounts = (v: number | ClientCounts): ClientCounts => (typeof v === 'number' ? { unknown: v } : v);
export const countTotal = (c: ClientCounts) => Object.values(c).reduce((a, n) => a + (n ?? 0), 0);

const make = (
  kind: FeatureKind,
  rows: [string, string][],
  hideable: (id: string) => boolean = () => false,
): Feature[] => rows.map(([id, label]) => ({ id: `${kind}:${id}`, label, kind, hideable: hideable(id) }));

const PALETTE = make(
  'palette',
  [
    ['view:explorer', 'Show Explorer'],
    ['view:changes', 'Show Source Control'],
    ['view:github', 'Show Pull Requests'],
    ['view:chats', 'Show Sessions'],
    ['view:sessions', 'Show Workspace'],
    ['tab:chat', 'Tab: Chat'],
    ['tab:code', 'Tab: Files'],
    ['tab:term', 'Tab: Terminal'],
    ['tab:agents', 'Tab: Agents'],
    ['codex:today', 'Mordin: Overview'],
    ['codex:tasks', 'Mordin: Tasks'],
    ['codex:meetings', 'Mordin: Meetings'],
    ['codex:jobs', 'Mordin: Jobs'],
    ['codex:wiki', 'Mordin: Wiki'],
    ['codex:summary', 'Mordin: Slack summary'],
    ['codex:board', 'Mordin: Board'],
    ['codex:search', 'Mordin: Search'],
    ['codex:newtask', 'Mordin: New task'],
    ['terminal', 'Toggle Terminal'],
    ['toggleSidebar', 'Toggle Left Sidebar'],
    ['toggleChat', 'Toggle Chat'],
    ['file', 'Go to File'],
    ['repo', 'Open Repository'],
    ['forkChat', 'Fork Chat'],
    ['compact', 'Compact Context'],
    ['review', 'Toggle Review Changes'],
    ['spec', 'Start with a spec'],
    ['stop', 'Stop the Agent'],
    ['theme', 'Toggle Theme'],
    ['notify', 'Toggle Notifications'],
    ['shortcuts', 'Keyboard shortcuts'],
    ['phone', 'Open on Phone'],
    ['restart', 'Restart Server When Agents Are Idle'],
    ['model', 'Pick a model'],
    ['effort', 'Pick an effort'],
    ['mode', 'Pick a permission mode'],
    ['newChat', 'New chat'],
    ['open', 'Open a chat, task, meeting or wiki page'],
  ],
  () => true,
);

export const FEATURES: Feature[] = [
  ...make(
    'page',
    [
      ['deploy', 'Deploy'],
      ['mcp', 'MCP Servers'],
      ['memory', 'Memory'],
      ['sketches', 'Sketches'],
      ['travel', 'Travel'],
      ['finance', 'Finance'],
      ['usage', 'Usage'],
      ['settings', 'Settings'],
      ['tools', 'Tools'],
    ],
    (id) => id !== 'settings' && id !== 'tools',
  ),
  ...make('tab', [
    ['codex', 'Mordin'],
    ['tasks', 'Tasks'],
    ['meetings', 'Meetings'],
    ['chat', 'Chat'],
    ['sessions', 'Sessions'],
  ]),
  ...make('list', [
    ['overview', 'Home'],
    ['tasks', 'Tasks'],
    ['meetings', 'Meetings'],
    ['jobs', 'Routines'],
    ['wiki', 'Library'],
  ]),
  ...PALETTE,
  ...make('sheet', [['more', 'Menu']]),
  ...make(
    'more',
    [
      ['files', 'Files'],
      ['terminal', 'Terminal'],
      ['changes', 'Source Control'],
      ['github', 'Pull Requests'],
    ],
    () => true,
  ),
  ...make('action', [
    ['approveRun', 'Approve a run'],
    ['startTask', 'Start a spec task'],
    ['buildAll', 'Build all tasks of a spec'],
  ]),
];

export const FEATURE_IDS = new Set(FEATURES.map((f) => f.id));
const HIDEABLE_IDS = new Set(FEATURES.filter((f) => f.hideable).map((f) => f.id));

export const hideableIds = (ids: unknown): string[] =>
  Array.isArray(ids) ? [...new Set(ids.filter((id): id is string => HIDEABLE_IDS.has(id)))] : [];

const DAY_MS = 86_400_000;

export const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;
