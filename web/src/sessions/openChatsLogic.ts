import type { LiveChat } from '../../../shared/protocol';
import {
  byUrgency,
  chatFinder,
  chatState,
  doneChats,
  repoName,
  type ChatSession,
  type Folder,
  type RepoGroup,
} from './pickers/folders';

// The rows above the folder groups in the Chats sidebar, and which listed chats are Done or unread.
type Ctx = {
  live: LiveChat[];
  chats: ChatSession[];
  folders: Folder[];
  filter: string;
  root: (id: string | null | undefined) => string | null | undefined;
};
export type PinnedRow = { c?: LiveChat; s?: ChatSession; title: string; repo: string };
export type SectionRows = { name: string; count: number; rows: { c?: LiveChat; s: ChatSession; repo: string }[] };

// The most urgent live chat whose root is the row.
const liveOf = (live: LiveChat[], root: Ctx['root'], id: string) =>
  [...live].sort(byUrgency).find((x) => root(x.sessionId) === id);

// A pinned chat shows its live chat when one is open, else its saved row; rows that miss the search drop out.
export function pinnedRows(pinned: Iterable<string>, { live, chats, folders, filter, root }: Ctx): PinnedRow[] {
  const find = chatFinder(filter, chats);
  return [...pinned].flatMap((id) => {
    const c = liveOf(live, root, id);
    const s = c ? undefined : chats.find((x) => x.sessionId === id);
    const item = c
      ? { c, title: c.title, repo: repoName(folders, c.cwd) }
      : s
        ? { s, title: s.title, repo: repoName(folders, s.cwd) }
        : null;
    return item && (!find.active || find.match(item.title, id, item.repo)) ? [item] : [];
  });
}

// Each named section with its chats that match the search; the count is the whole section. Empty sections drop out.
export function sectionRows(
  sections: { name: string; chats: ChatSession[] }[],
  { live, chats, folders, filter, root }: Ctx,
): SectionRows[] {
  const find = chatFinder(filter, chats);
  return sections
    .map((g) => ({
      name: g.name,
      count: g.chats.length,
      rows: g.chats.flatMap((s) => {
        const c = liveOf(live, root, s.sessionId);
        const repo = repoName(folders, s.cwd);
        return !find.active || find.match(s.title, s.sessionId, repo) ? [{ c, s, repo }] : [];
      }),
    }))
    .filter((g) => g.rows.length);
}

// The Done chats among every listed row: folder groups, pinned rows and section rows (live when open, else saved).
export function listedDone(
  groups: RepoGroup[],
  pinned: PinnedRow[],
  sections: SectionRows[],
  seen: Record<string, number>,
  savedById: ReadonlyMap<string, ChatSession>,
) {
  const rows = [...pinned, ...sections.flatMap((g) => g.rows)];
  return doneChats(
    [...groups.flatMap((g) => g.open), ...rows.flatMap((r) => (r.c ? [r.c] : []))],
    [...groups.flatMap((g) => g.recent), ...rows.flatMap((r) => (r.c || !r.s ? [] : [r.s]))],
    seen,
    savedById,
  );
}

// The live chat ids in sidebar order that are Done or need the user, for ⌥⇧↓ / ⌥⇧↑.
export const unreadOrder = (
  order: string[],
  live: LiveChat[],
  savedById: ReadonlyMap<string, ChatSession>,
  seen: Record<string, number>,
) =>
  order.filter((id) => {
    const c = live.find((x) => x.id === id);
    const state = c && chatState({ live: c, saved: c.sessionId ? savedById.get(c.sessionId) : undefined }, seen);
    return state === 'done' || state === 'needs';
  });
