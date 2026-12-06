import { useEffect, useState } from 'react';
import { deleteRequest } from './sessionApi';
import { notice } from '../app/store';
import { type ConfirmRequest, Button, IconButton, ListRow, SectionHeader } from '../ui';
import { chatMatches } from '../../../shared/chat/chatSearch';
import { queryWords } from '../../../shared/text/match';
import type { BinnedSession } from '../../../shared/protocol';
import { binLeft, deleteChat, get, repoName, restoreChat, type Folder } from './pickers/folders';
import { metaLine } from './ChatRows';

// While the Sessions search has text, the bin shows only its chats that match, behind a "Show N in the bin" row.
export function Bin({
  folders,
  filter,
  ask,
  onRestore,
}: {
  folders: Folder[];
  filter: string;
  ask: (r: ConfirmRequest) => void;
  onRestore: (b: BinnedSession) => void;
}) {
  const [list, setList] = useState<BinnedSession[]>([]);
  const [open, setOpen] = useState(false);
  const searching = queryWords(filter).length > 0;
  useEffect(() => setOpen(false), [searching]);
  useEffect(() => {
    const load = () => get('/api/sessions/bin').then((x) => x && setList(x));
    load();
    window.addEventListener('agentview:bin', load);
    return () => window.removeEventListener('agentview:bin', load);
  }, []);
  const shown = searching ? list.filter((b) => chatMatches(filter, b.title, null, repoName(folders, b.cwd))) : list;
  if (!shown.length) return null;
  const restore = async (b: BinnedSession) => {
    if (!(await restoreChat(b.sessionId))) return notice('Could not restore the chat. It is still in the bin.');
    setList((l) => l.filter((x) => x.sessionId !== b.sessionId));
    notice('Chat restored');
    onRestore(b);
  };
  const empty = () =>
    ask({
      title: 'Empty the bin?',
      detail: `${list.length} ${list.length === 1 ? 'chat' : 'chats'}`,
      warning: 'The transcripts are removed permanently.',
      action: 'Empty bin',
      run: async () => {
        const r = await deleteRequest('/api/sessions/bin');
        if (!r?.ok) return notice('Could not empty the bin');
        setList([]);
      },
    });
  const rows =
    open &&
    shown.map((b) => (
      <BinRow
        key={b.sessionId}
        b={b}
        folders={folders}
        onRestore={() => restore(b)}
        onDelete={() =>
          ask(deleteChat(b, () => setList((l) => l.filter((x) => x.sessionId !== b.sessionId)), notice, true))
        }
      />
    ));
  if (searching)
    return (
      <div className="bin">
        <Button variant="ghost" small className="more" onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide the bin' : `Show ${shown.length} in the bin`}
        </Button>
        {rows}
      </div>
    );
  return (
    <div className="bin">
      <SectionHeader
        label="Bin"
        open={open}
        onToggle={() => setOpen((v) => !v)}
        count={list.length}
        actions={<IconButton icon="trash" label="Empty bin" onClick={empty} />}
      />
      {rows}
    </div>
  );
}

export function BinRow({
  b,
  folders,
  onRestore,
  onDelete,
}: {
  b: BinnedSession;
  folders: Folder[];
  onRestore: () => void;
  onDelete: () => void;
}) {
  return (
    <ListRow
      size="nav"
      icon="trash"
      label={b.title || 'Untitled'}
      tip={`${b.title}\n${b.cwd}\nDeleted for good after 7 days`}
      description={metaLine(repoName(folders, b.cwd), binLeft(b.deletedAt))}
      actions={
        <>
          <IconButton icon="discard" label="Restore chat" onClick={onRestore} />
          <IconButton icon="close" label="Delete for good" onClick={onDelete} />
        </>
      }
    />
  );
}
