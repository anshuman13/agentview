import { useEffect, useState, type ReactNode } from 'react';
import { Button, IconButton } from './Button';
import { TextField } from './Forms';
import { cx, reveal } from './util';

export type ApprovalFact = { label: string; value: string };

// Every yes or no in one shape: the exact text that will go out with its recipient, subject and attachment,
// Not now and one primary button named for the act ("Send", "Create", "Post"). Edit is the pencil in the header;
// onEdit gets the changed text, and act receives the text as shown so an edit made a moment ago is what goes out.
export function ApprovalCard({
  title,
  facts = [],
  text,
  act,
  onAct,
  onNotNow,
  onEdit,
  busy = false,
  error,
  quiet = false,
  extra,
  className,
}: {
  title: ReactNode;
  facts?: ApprovalFact[];
  text: string;
  act: string;
  onAct: (text: string) => void;
  onNotNow?: () => void;
  onEdit?: (text: string) => void;
  busy?: boolean;
  error?: string;
  quiet?: boolean;
  extra?: ReactNode;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  useEffect(() => {
    if (!editing) setDraft(text);
  }, [text, editing]);
  const keep = () => {
    setEditing(false);
    if (draft.trim() !== text) onEdit?.(draft.trim());
  };
  const go = () => {
    if (editing) keep();
    onAct(editing ? draft.trim() : text);
  };
  return (
    <section className={cx('approval', className)} aria-label={typeof title === 'string' ? title : undefined}>
      <header className="approval-head">
        <span className="approval-title">{title}</span>
        {onEdit && !editing && <IconButton icon="edit" label="Edit" onClick={() => setEditing(true)} />}
      </header>
      {facts.length > 0 && (
        <dl className="approval-facts">
          {facts.map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {editing ? (
        <TextField
          bare
          multiline
          className="approval-text"
          autoFocus
          rows={3}
          value={draft}
          aria-label={`${act} text`}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={reveal}
          onBlur={keep}
        />
      ) : (
        <div className="approval-text">{text}</div>
      )}
      {extra}
      {error && <div className="approval-err">Not done: {error}</div>}
      <div className="approval-bar">
        {onNotNow && (
          <Button variant="ghost" small disabled={busy} onClick={onNotNow}>
            Not now
          </Button>
        )}
        <Button
          small
          variant={quiet ? 'secondary' : 'primary'}
          loading={busy}
          disabled={busy}
          onMouseDown={(e) => e.preventDefault()}
          onClick={go}
        >
          {error ? 'Retry' : act}
        </Button>
      </div>
    </section>
  );
}
