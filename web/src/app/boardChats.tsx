// The planning board's links to chats, which join the hub's cards with the chat list and pull requests: Add to card in
// a chat's menu, the card sheet's linked chats and the card's pull request chip. They live in the shell because they
// use three features.
import { useState } from 'react';
import { CARD, COLUMN_LABEL, columnOf, linkChat, repoName, unlinkChat } from '../../../shared/board/board';
import { useAssistantStore, useAssistantTable } from '../hub/data';
import { MetaItem } from '../hub/board/BoardCard';
import type { CardPr } from '../hub/board/boardData';
import { ChatPr } from '../ops/pulls';
import { showChat } from '../sessions/openChat';
import { savedChats } from '../sessions/pickers/folders';
import { Button, FormRow, IconButton, ListRow, QuickPick, toast } from '../ui';
import { Icon } from '../ui/Icon';
import { useStore } from './store';

// The pull request chip: one PR shows its number and opens it; several show "3 PRs", and the tile opens the sheet.
export function PrChip({ prs }: { prs: CardPr[] }) {
  if (!prs.length) return null;
  if (prs.length > 1) return <MetaItem icon="git-pull-request">{prs.length} PRs</MetaItem>;
  return (
    <span className="bd-meta-item">
      <Icon name="git-pull-request" small />
      <ChatPr n={prs[0].n} cwd={prs[0].cwd} className="bd-pr" />
    </span>
  );
}

// Add to card, from a chat's More menu: every card, those in the chat's repo first, Done and Dropped last. The chat
// counts toward the card's tokens and shows its pull request there.
export function CardPick({ session, cwd, onClose }: { session: string; cwd: string; onClose: () => void }) {
  const store = useAssistantStore();
  const items = useAssistantTable('items');
  const cards = items.filter((r) => r.status === CARD && !r.deleted);
  const here = (repo: string | null | undefined) => !!repo && (cwd === repo || cwd.startsWith(`${repo}/`));
  const rank = (r: (typeof cards)[number]) =>
    (here(r.repo) ? 0 : 2) + (['done', 'dropped'].includes(columnOf(r.board)) ? 1 : 0);
  const list = [...cards].sort((a, b) => rank(a) - rank(b) || b.updated_at - a.updated_at);
  const picks = list.map((r) => ({
    value: r.id,
    label: r.title || 'Untitled',
    detail: [COLUMN_LABEL[columnOf(r.board)], r.repo && repoName(r.repo)].filter(Boolean).join(' · '),
    disabled: linkChat(r.chats, session) === null,
  }));
  return (
    <QuickPick
      title="Add to card"
      note={picks.length ? undefined : 'No cards yet. Add one on the Board page.'}
      items={picks}
      onPick={(id) => {
        const row = cards.find((r) => r.id === id);
        const chats = row && linkChat(row.chats, session);
        onClose();
        if (!row || !chats) return;
        void store.update(row, { chats });
        toast(`Added to ${row.title || 'Untitled'}`, {
          undo: () => void store.update(row, { chats: unlinkChat(chats, session) }),
        });
      }}
      onClose={onClose}
    />
  );
}

const inRepo = (repo: string, cwd: string) => !repo || cwd === repo || cwd.startsWith(`${repo}/`);

// The card's linked chats: each with its title and, while it runs, its pull request; a click shows the chat. Add chat
// picks from the repo's chats, newest first. The chats count toward the card's tokens used.
export function CardChats({
  repo,
  chats,
  setChats,
  onOpen,
}: {
  repo: string;
  chats: string[];
  setChats: (chats: string[]) => void;
  onOpen: () => void;
}) {
  const live = useStore((s) => s.live);
  const [picking, setPicking] = useState(false);
  const saved = savedChats();
  const liveOf = (id: string) => live.find((c) => c.sessionId === id || c.firstSession === id);
  const title = (id: string) => saved.find((s) => s.sessionId === id)?.title || liveOf(id)?.title || 'Untitled chat';
  const choices = saved
    .filter((s) => !s.parentId && inRepo(repo, s.cwd) && !chats.includes(s.sessionId))
    .sort((a, b) => b.lastModified - a.lastModified)
    .map((s) => ({ value: s.sessionId, label: s.title || 'Untitled', detail: repoName(s.cwd) }));
  return (
    <>
      <FormRow label="Chats" hint={chats.length ? undefined : 'Linked chats count toward the tokens used'}>
        <Button small icon="add" onClick={() => setPicking(true)}>
          Add chat
        </Button>
      </FormRow>
      {chats.length > 0 && (
        <div className="bd-chats">
          {chats.map((id) => {
            const c = liveOf(id);
            return (
              <ListRow
                key={id}
                icon="comment-discussion"
                label={title(id)}
                description={c?.pr ? <ChatPr n={c.pr} cwd={c.cwd} className="bd-pr" /> : undefined}
                onClick={() => {
                  onOpen();
                  showChat({ sessionId: id });
                }}
                trailing={
                  <IconButton
                    icon="close"
                    label="Remove chat"
                    onClick={(e) => {
                      e.stopPropagation();
                      setChats(chats.filter((x) => x !== id));
                    }}
                  />
                }
              />
            );
          })}
        </div>
      )}
      {picking && (
        <QuickPick
          title="Add chat"
          note={choices.length ? undefined : repo ? 'No other chats in this repo' : 'No other chats'}
          items={choices}
          onPick={(id) => {
            setChats([...chats, id]);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}
