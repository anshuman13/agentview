import { memo, useState, type ReactNode } from 'react';
import { contestOf, sourcesOf, type Fact } from '../data/wiki/wiki';
import type { Mentions } from '../meetings/data/mentions';
import { Button, IconButton, ListRow, TextField } from '../../ui';
import { ago } from '../../ui/util';
import { SourceChip } from './Chips';
import { ClaimMenu } from './ClaimMenu';
import { useClaimEdits } from './useClaimEdits';
import { useReview } from './Review';
import { actionsFor, shortDate, type ClaimButton } from './shared';

export function ClaimTextForm({
  draft,
  setDraft,
  onSave,
  onCancel,
  rows,
}: {
  draft: string;
  setDraft: (v: string) => void;
  onSave: () => void;
  onCancel: () => void;
  rows: number;
}) {
  return (
    <span className="wk-contest-form">
      <TextField
        multiline
        autoFocus
        rows={rows}
        value={draft}
        aria-label="Claim"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') onCancel();
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onSave();
        }}
      />
      <span className="wk-contest-btns">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" onClick={onSave}>
          Save
        </Button>
      </span>
    </span>
  );
}

// A decided claim loses its buttons, so focus moves on to the next proposed claim, else to the claim's row or the one above.
function keepFocus(from: HTMLElement, decide: () => void) {
  const li = from.closest('li');
  const next = [...document.querySelectorAll<HTMLElement>('.wk-item button[aria-label=Approve]')].find(
    (b) => li && !li.contains(b) && li.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
  const above = li?.previousElementSibling?.querySelector<HTMLElement>('button');
  decide();
  requestAnimationFrame(() =>
    [next, li?.querySelector<HTMLElement>('button'), above].find((b) => b?.isConnected)?.focus(),
  );
}

export const Claim = memo(function Claim({
  fact,
  old,
  page,
  flash,
  mentions,
  stale,
  ungiven,
}: {
  fact: Fact;
  old: Fact[];
  page: string;
  flash: boolean;
  mentions?: Mentions;
  stale?: boolean;
  ungiven?: boolean;
}) {
  const review = useReview();
  const edits = useClaimEdits(fact, page);
  const proposed = fact.state === 'proposed';
  const [contesting, setContesting] = useState(false);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [menu, setMenu] = useState(false);
  const c = contestOf(fact);
  const sources = sourcesOf(fact);
  const startEdit = () => {
    setDraft(fact.text ?? '');
    setEditing(true);
  };
  const save = () => {
    setEditing(false);
    edits.save(draft);
  };
  const contest = () => {
    edits.contest(note);
    setContesting(false);
    setNote('');
  };
  const { buttons, menu: items } = actionsFor(fact, { stale, editing, contesting });
  const actions = { ...edits, edit: startEdit, contest: () => setContesting(true) };
  const button: Record<ClaimButton, ReactNode> = {
    reject: (
      <IconButton
        key="reject"
        icon="close"
        label="Reject"
        onClick={(e) => keepFocus(e.currentTarget, () => review.reject([fact]))}
      />
    ),
    approve: (
      <IconButton
        key="approve"
        icon="check"
        label="Approve"
        onClick={(e) => keepFocus(e.currentTarget, () => review.approve([fact]))}
      />
    ),
    confirm: (
      <Button key="confirm" small onClick={edits.confirm}>
        Confirm
      </Button>
    ),
    more: (
      <ClaimMenu
        key="more"
        fact={fact}
        items={items}
        actions={actions}
        open={menu}
        setOpen={setMenu}
        mentions={mentions}
        stale={stale}
      />
    ),
  };
  return (
    <li className={`wk-item${flash ? ' flash' : ''}`} id={`claim-${fact.id}`}>
      <ListRow
        size="nav"
        label={
          editing ? (
            <ClaimTextForm
              draft={draft}
              setDraft={setDraft}
              onSave={save}
              onCancel={() => setEditing(false)}
              rows={2}
            />
          ) : (
            fact.text
          )
        }
        description={
          editing ? undefined : (
            <>
              {ungiven && <span>Not given to chats</span>}
              {proposed && <span>Proposed</span>}
              {c && (
                <span>
                  Contested by {c.by} - {ago(c.at, ' ago')}
                </span>
              )}
              {sources[0] && <SourceChip s={sources[0]} />}
            </>
          )
        }
        {...(buttons.every((b) => b === 'more')
          ? { actions: buttons.map((b) => button[b]) }
          : { trailing: buttons.map((b) => button[b]) })}
      />
      {contesting && (
        <div className="wk-contest-form">
          <TextField
            multiline
            autoFocus
            rows={2}
            value={note}
            aria-label="Why this claim is wrong"
            placeholder="What is wrong or out of date? Link a source if you have one."
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setContesting(false);
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) contest();
            }}
          />
          <div className="wk-contest-btns">
            <Button onClick={() => setContesting(false)}>Cancel</Button>
            <Button variant="primary" onClick={contest}>
              Contest
            </Button>
          </div>
        </div>
      )}
      {c?.note && <div className="wk-contest-note">{c.note}</div>}
      {old.map((o) => (
        <div key={o.id} className="wk-old">
          <s>{o.text}</s>
          <span>Replaced {o.at != null ? shortDate(o.at) : ''}</span>
        </div>
      ))}
    </li>
  );
});
