import { useState } from 'react';
import { useAssistantStore, useAssistantData } from '../data';
import type { ItemRow } from '../data/sync';
import { errorText, splitTitle } from '../data/tasks/engine';
import { queryWords, rowMatcher } from '../data/wiki/wiki';
import { Icon } from '../../ui/Icon';
import { Button, IconButton, Pressable, TextField, toast } from '../../ui';
import { ago } from '../../ui/util';
import { ShowMore, useWindow } from '../../ui/useWindow';
import { useFocusBack, useView } from '../view';
import { caretLine, RelatedStrip } from '../Related';
import { shownTitle } from '../../../../shared/util';

// A loose note: a capture that is not a task. Tap to edit; the first line is its title.
function NoteCard({ row }: { row: ItemRow }) {
  const store = useAssistantStore();
  const full = [row.title ?? '', row.text ?? ''].filter(Boolean).join('\n');
  const [text, setText] = useState<string | null>(null);
  const [line, setLine] = useState('');
  const card = useFocusBack<HTMLButtonElement>(text !== null);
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
      <div className="wk-card wk-note editing">
        <TextField bare multiline rows={2} autoFocus value={text} aria-label="Note" onChange={(e) => { setText(e.target.value); setLine(caretLine(e.target)); }} onBlur={save} onKeyDown={(e) => e.key === 'Escape' && setText(null)} />
        <RelatedStrip text={line} profile={row.profile} skip={row.id} />
        <span className="wk-card-foot">
          <Button size="sm" onMouseDown={(e) => e.preventDefault()} onClick={toTask}>Make task</Button>
          <span className="spacer" />
          <IconButton icon="trash" small label="Delete" onMouseDown={(e) => e.preventDefault()} onClick={remove} />
        </span>
      </div>
    );
  }
  return (
    <Pressable ref={card} className="wk-card wk-note" onClick={() => setText(full)}>
      <span className="wk-card-title">{shownTitle(row)}</span>
      {row.text && <span className="wk-card-summary">{row.text}</span>}
      <span className="wk-card-foot"><span>{ago(row.updated_at, ' ago')}</span><span className="spacer" /><span>{row.profile === 'personal' ? 'Personal' : 'Work'}</span></span>
    </Pressable>
  );
}

function NewNoteCard() {
  const store = useAssistantStore();
  const { filter } = useView();
  const [text, setText] = useState<string | null>(null);
  const card = useFocusBack<HTMLButtonElement>(text !== null);
  const create = () => {
    const t = text?.trim();
    setText(null);
    if (t) store.capture(t, 'note', filter === 'personal' ? 'personal' : 'work').catch((err) => toast(`Note not saved: ${errorText(err)}`));
  };
  if (text === null) return <Pressable ref={card} className="wk-card wk-new" onClick={() => setText('')}><Icon name="add" /> New note</Pressable>;
  return (
    <div className="wk-card wk-new wk-note editing">
      <TextField bare multiline rows={2} autoFocus value={text} placeholder="First line is the title" aria-label="New note" onChange={(e) => setText(e.target.value)} onBlur={create} onKeyDown={(e) => e.key === 'Escape' && setText(null)} />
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
      <div className="wk-label">Notes</div>
      <div className="wk-cards">
        {notes.slice(0, shown).map((r) => <NoteCard key={r.profile + r.id} row={r} />)}
        {!words.length && <NewNoteCard />}
      </div>
      <ShowMore shown={shown} total={notes.length} onMore={more} />
    </section>
  );
}
