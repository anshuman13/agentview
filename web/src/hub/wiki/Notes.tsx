import { useState } from 'react';
import { useAssistantStore, useAssistantData } from '../data';
import type { ItemRow } from '../data/sync';
import { errorText, splitTitle } from '../data/tasks/engine';
import { queryWords, rowMatcher } from '../data/wiki/wiki';
import { Button, IconButton, ListRow, RowList, SectionHeader, TextField, toast } from '../../ui';
import { ago } from '../../ui/util';
import { ShowMore, useWindow } from '../../ui/hooks/useWindow';
import { useFocusBack, useView } from '../view';
import { caretLine, RelatedStrip } from '../Related';
import { shownTitle } from '../../../../shared/util';

// A loose note: a capture that is not a task. Click to edit; the first line is its title.
function NoteCard({ row }: { row: ItemRow }) {
  const store = useAssistantStore();
  const full = [row.title ?? '', row.text ?? ''].filter(Boolean).join('\n');
  const [text, setText] = useState<string | null>(null);
  const [line, setLine] = useState('');
  const card = useFocusBack<HTMLDivElement>(text !== null);
  const remove = () => {
    void store.update(row, { deleted: 1 });
    toast('Note deleted', { undo: () => void store.update(row, { deleted: 0 }) });
  };
  const save = () => {
    const t = text?.trim();
    setText(null);
    if (t == null || t === full) return;
    if (!t) return remove();
    void store.update(row, splitTitle(t));
  };
  // The card leaves the notes without a blur, so the edit in the field goes with the status.
  const toTask = () => {
    const t = text?.trim();
    void store.update(row, { ...(t && t !== full ? splitTitle(t) : {}), status: 'open' });
    toast('Moved to Today', { undo: () => void store.update(row, { status: 'note' }) });
  };
  if (text !== null) {
    return (
      <div className="wk-note-edit">
        <TextField
          multiline
          rows={2}
          autoFocus
          value={text}
          aria-label="Note"
          onChange={(e) => {
            setText(e.target.value);
            setLine(caretLine(e.target));
          }}
          onBlur={save}
          onKeyDown={(e) => e.key === 'Escape' && setText(null)}
        />
        <RelatedStrip text={line} profile={row.profile} skip={row.id} />
        <span className="wk-note-foot">
          <Button small onMouseDown={(e) => e.preventDefault()} onClick={toTask}>
            Make task
          </Button>
          <span className="spacer" />
          <IconButton icon="trash" label="Delete" onMouseDown={(e) => e.preventDefault()} onClick={remove} />
        </span>
      </div>
    );
  }
  return (
    <ListRow
      ref={card}
      size="nav"
      icon="note"
      label={shownTitle(row)}
      description={row.text?.split('\n')[0]}
      trailing={
        <>
          {row.profile === 'personal' ? 'Personal' : 'Work'} · {ago(row.updated_at, ' ago')}
        </>
      }
      onClick={() => setText(full)}
    />
  );
}

function NewNoteCard() {
  const store = useAssistantStore();
  const { filter } = useView();
  const [text, setText] = useState<string | null>(null);
  const card = useFocusBack<HTMLDivElement>(text !== null);
  const create = () => {
    const t = text?.trim();
    setText(null);
    if (t)
      store
        .capture(t, 'note', filter === 'personal' ? 'personal' : 'work')
        .catch((err) => toast(`Note not saved: ${errorText(err)}`));
  };
  if (text === null)
    return <ListRow ref={card} size="nav" icon="add" label="New note" className="wk-add" onClick={() => setText('')} />;
  return (
    <div className="wk-note-edit">
      <TextField
        multiline
        rows={2}
        autoFocus
        value={text}
        placeholder="First line is the title"
        aria-label="New note"
        onChange={(e) => setText(e.target.value)}
        onBlur={create}
        onKeyDown={(e) => e.key === 'Escape' && setText(null)}
      />
    </div>
  );
}

export function Notes({ query }: { query: string }) {
  const snap = useAssistantData();
  const { filter } = useView();
  const words = queryWords(query);
  const hit = rowMatcher<ItemRow>(words, 'note', (r) => [r.title, r.text]);
  const notes = snap.items
    .filter((r) => !r.deleted && r.status === 'note' && (filter === 'all' || r.profile === filter))
    .filter((r) => !words.length || hit(r))
    .sort((a, b) => b.updated_at - a.updated_at);
  const [shown, more] = useWindow(`${filter}|${query}`);
  if (words.length && !notes.length) return null;
  return (
    <section>
      <SectionHeader label="Notes" count={notes.length || undefined} />
      <RowList label="Notes" className="wk-rows">
        {notes.slice(0, shown).map((r) => (
          <NoteCard key={r.profile + r.id} row={r} />
        ))}
        {!words.length && <NewNoteCard />}
      </RowList>
      <ShowMore shown={shown} total={notes.length} onMore={more} />
    </section>
  );
}
