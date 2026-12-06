import { useEffect, useState, type ReactNode } from 'react';
import { useStore } from '../app/store';
import { IconButton, ListRow, SectionHeader, Tooltip } from '../ui';
import { ago, markSegments } from '../ui/util';
import { queryWords } from '../codex/data/ask/match';
import { folderBadge, groupGlance, type ChatSession, type RepoGroup } from './pickers/folders';
import { metaLine } from './ChatRows';
import { searchMessages } from './sessionApi';
import { searchHitRows } from '../../../shared/chat/subChats';
import type { LiveChat } from '../../../shared/protocol';

const RECENT = 5;

type GroupProps = {
  g: RepoGroup;
  open: boolean;
  full: boolean;
  filter: string;
  seen: Record<string, number>;
  row: (c: LiveChat) => ReactNode;
  savedRow: (s: ChatSession) => ReactNode;
  onToggle: () => void;
  onFull: () => void;
  onNew: () => void;
};

// One folder in the Chats sidebar: its head with the glance badge and New chat, then open chats and the recent saved ones.
export function RepoGroupView({ g, open, full, filter, seen, row, savedRow, onToggle, onFull, onNew }: GroupProps) {
  return (
    <div>
      <SectionHeader
        className="repo-head"
        label={g.name}
        open={open}
        onToggle={onToggle}
        meta={<GroupGlance g={g} seen={seen} />}
        actions={<IconButton icon="add" label={`New chat in ${g.name}`} onClick={onNew} />}
      />
      {open && g.open.filter((c) => !c.pending).map((c) => row(c))}
      {open && (full || filter ? g.recent : g.recent.slice(0, RECENT)).map((s) => savedRow(s))}
      {open && !filter && g.recent.length > RECENT && (
        <ListRow
          size="nav"
          className="show-more"
          icon="blank"
          label={full ? 'Show less' : `Show all ${g.recent.length}`}
          onClick={onFull}
        />
      )}
    </div>
  );
}

function GroupGlance({ g, seen }: { g: RepoGroup; seen: Record<string, number> }) {
  const live = useStore((s) => s.live);
  const badge = folderBadge(groupGlance(g, seen, live));
  return (
    badge && (
      <Tooltip text={badge.label}>
        <span className="badge new" aria-label={badge.label}>
          {badge.count}
        </span>
      </Tooltip>
    )
  );
}

type MessageHit = {
  sessionId: string;
  parentId?: string;
  role: 'user' | 'assistant';
  text: string;
  at: string;
  title: string;
};
export type ChatHit = ReturnType<typeof searchHitRows<MessageHit>>[number];

export const messageMeta = (h: Pick<MessageHit, 'title' | 'role' | 'at'>) =>
  metaLine(h.title || 'Untitled', h.role === 'user' ? 'You' : 'Agent', h.at ? ago(h.at) : undefined);

// The Messages list under the folders: each hit with the search words in bold.
export function MessageHits({
  hits,
  filter,
  titleOf,
  onOpen,
}: {
  hits: ChatHit[];
  filter: string;
  titleOf: (session: string) => string | undefined;
  onOpen: (h: ChatHit) => void;
}) {
  if (!hits.length) return null;
  return (
    <>
      <SectionHeader label="Messages" count={hits.length} />
      {hits.map((h) => (
        <ListRow
          key={h.session}
          size="nav"
          className="chat-hit"
          icon="comment"
          label={markSegments(h.text, queryWords(filter)).map((x, i) => (x.hit ? <b key={i}>{x.text}</b> : x.text))}
          tip={h.text}
          description={messageMeta({ ...h, title: titleOf(h.session) || h.title })}
          onClick={() => onOpen(h)}
        />
      ))}
    </>
  );
}

// Prompts and replies of every chat matching the sidebar search, from 3 characters.
export function useMessageSearch(filter: string) {
  const [hits, setHits] = useState<ChatHit[]>([]);
  useEffect(() => {
    const q = filter.trim();
    if (q.length < 3) {
      setHits([]);
      return;
    }
    let live = true;
    const t = setTimeout(
      () =>
        searchMessages(q).then(
          (l) => live && setHits(Array.isArray(l) ? searchHitRows<MessageHit>(l) : []),
          () => live && setHits([]),
        ),
      300,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [filter]);
  return hits;
}
