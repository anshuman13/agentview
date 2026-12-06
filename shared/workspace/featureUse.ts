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
// split7 and split30 count the same uses as n7 and n30 by device; empty when the reply has no device counts.
export type UsedFeature = Feature & {
  n7: number;
  n30: number;
  last: string;
  split7: ClientCounts;
  split30: ClientCounts;
};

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
    ['tab:browser', 'Tab: Browser'],
    ['tab:agents', 'Tab: Agents'],
    ['codex:today', 'Codex: Overview'],
    ['codex:tasks', 'Codex: Tasks'],
    ['codex:meetings', 'Codex: Meetings'],
    ['codex:jobs', 'Codex: Jobs'],
    ['codex:wiki', 'Codex: Wiki'],
    ['codex:summary', 'Codex: Slack summary'],
    ['codex:goals', 'Codex: All goals'],
    ['codex:search', 'Codex: Search'],
    ['codex:newtask', 'Codex: New task'],
    ['terminal', 'Toggle Terminal'],
    ['switchEditor', 'Switch File and Browser'],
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
      ['sketches', 'Sketches'],
      ['travel', 'Travel'],
      ['finance', 'Finance'],
      ['usage', 'Usage'],
      ['settings', 'Settings'],
    ],
    (id) => id !== 'settings',
  ),
  ...make('tab', [
    ['codex', 'Codex'],
    ['chat', 'Chat'],
    ['sessions', 'Sessions'],
  ]),
  ...make('list', [
    ['overview', 'Overview'],
    ['tasks', 'Tasks'],
    ['meetings', 'Meetings'],
    ['jobs', 'Jobs'],
    ['wiki', 'Wiki'],
  ]),
  ...PALETTE,
  ...make('sheet', [
    ['needsYou', 'Needs you'],
    ['more', 'More'],
  ]),
  ...make(
    'more',
    [
      ['files', 'Files'],
      ['browser', 'Browser'],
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

// The known hideable ids, once each; anything that is not a list gives none.
export const hideableIds = (ids: unknown): string[] =>
  Array.isArray(ids) ? [...new Set(ids.filter((id): id is string => HIDEABLE_IDS.has(id)))] : [];
const FEATURE_BY_ID = new Map(FEATURES.map((f) => [f.id, f]));

const FAMILY_ALIAS: Record<string, string> = { pin: 'open' };

// Page commands are counted as pages, so they have no palette feature.
export function paletteFeature(commandId: string): string | null {
  const head = commandId.split(':')[0];
  const family = `palette:${FAMILY_ALIAS[head] ?? head}`;
  const id = FEATURE_IDS.has(family) ? family : `palette:${commandId}`;
  return FEATURE_IDS.has(id) ? id : null;
}

export const shownFeature = (id: string, hidden: readonly string[]) => !hidden.includes(id);

const DAY_MS = 86_400_000;

export const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;

const add = (into: ClientCounts, from: ClientCounts | undefined) => {
  for (const [k, n] of Object.entries(from ?? {}) as [keyof ClientCounts, number][])
    if (n > 0) into[k] = (into[k] ?? 0) + n;
};

// Features with no count in the kept days, and the rest by uses in the last window days (fewest first), then by label.
export function featureRows(
  days: UseDays,
  today: string,
  window: 7 | 30,
  clients: UseClients = {},
): { never: Feature[]; used: UsedFeature[] } {
  const rows = new Map<string, UsedFeature>();
  const at = dayNumber(today);
  for (const [day, counts] of Object.entries(days)) {
    const age = at - dayNumber(day);
    for (const [id, n] of Object.entries(counts)) {
      const f = FEATURE_BY_ID.get(id);
      if (!f || n <= 0) continue;
      const row = rows.get(id) ?? { ...f, n7: 0, n30: 0, last: day, split7: {}, split30: {} };
      const split = clients[day]?.[id];
      if (age < 7) {
        row.n7 += n;
        add(row.split7, split);
      }
      if (age < 30) {
        row.n30 += n;
        add(row.split30, split);
      }
      if (day > row.last) row.last = day;
      rows.set(id, row);
    }
  }
  const count = (r: UsedFeature) => (window === 7 ? r.n7 : r.n30);
  const byLabel = (a: Feature, b: Feature) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0);
  return {
    never: FEATURES.filter((f) => !rows.has(f.id)).sort(byLabel),
    used: [...rows.values()].sort((a, b) => count(a) - count(b) || byLabel(a, b)),
  };
}

// "phone 60, desktop 37": devices with uses, most first, ties by name, unknown last; empty with no device counts.
export const splitText = (split: ClientCounts) =>
  (Object.entries(split) as [string, number][])
    .filter(([, n]) => n > 0)
    .sort(([a, x], [b, y]) => +(a === 'unknown') - +(b === 'unknown') || y - x || (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, n]) => `${k} ${n}`)
    .join(', ');
