import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cancelUnsent, queuedFor, useStore } from '../../../app/store';
import { Icon } from '../../../ui/Icon';
import { IconButton, ShowToggle, Tooltip } from '../../../ui';
import { readBox, saveBox } from './boxOpen';
import { insertText, sendNow, unqueue } from '../../chatActions';
import { imageUrl } from '../../chatApi';
import { userParts } from '../../composer/composerLogic';
import { sentAt, type Item } from './steps';

const FOLD_LINES = 6;

function Folded({ id, className, children }: { id: string; className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(() => readBox(id, false));
  const [long, setLong] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: children is the trigger: new text is measured again
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setLong(el.scrollHeight > FOLD_LINES * parseFloat(getComputedStyle(el).lineHeight) + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [children]);
  const toggle = () => {
    saveBox(id, !open);
    setOpen(!open);
  };
  return (
    <>
      <div ref={ref} className={`${className}${open ? '' : ' folded'}`}>
        {children}
      </div>
      {long && <ShowToggle open={open} onClick={toggle} />}
    </>
  );
}

export function UserImage({ path }: { path: string }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <>
      {!loaded && <span className="tr-image-tag">Image: {path.split('/').pop()}</span>}
      {!failed && (
        <img
          className="tr-image"
          hidden={!loaded}
          src={imageUrl(path)}
          alt={path}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      )}
    </>
  );
}

function UserText({ id, text }: { id: string; text: string }) {
  const parts = useMemo(() => userParts(text), [text]);
  return (
    <Folded id={`prompt-${id}`} className="tr-user-text">
      {/* biome-ignore lint/suspicious/noArrayIndexKey: a sent prompt's parts never change */}
      {parts.map((p, i) => ('image' in p ? <UserImage key={i} path={p.image} /> : <div key={i}>{p.text}</div>))}
    </Folded>
  );
}

function QueuedActs({ onDelete, onEdit, onSend }: { onDelete?: () => void; onEdit?: () => void; onSend?: () => void }) {
  return (
    <span className="tr-queued-acts">
      {onDelete && <IconButton icon="trash" label="Delete" onClick={onDelete} />}
      {onEdit && <IconButton icon="edit" label="Edit" onClick={onEdit} />}
      {onSend && <IconButton icon="arrow-up" label="Send now" onClick={onSend} />}
    </span>
  );
}

export function UnsentRows() {
  const outbox = useStore((s) => s.outbox);
  const chat = useStore((s) => s.session.id);
  return (
    <>
      {queuedFor(outbox, chat).map((q) => (
        <div key={q.id} className="tr-user queued">
          <UserText id={q.id} text={q.text} />
          <QueuedActs
            onDelete={() => cancelUnsent(q.id)}
            onEdit={() => {
              cancelUnsent(q.id);
              insertText(q.text);
            }}
          />
        </div>
      ))}
    </>
  );
}

export function UserRow({
  it,
  label,
  readOnly,
}: {
  it: Extract<Item, { kind: 'user' }>;
  label: string;
  readOnly?: boolean;
}) {
  return (
    <div id={`turn-${it.id}`} className={`tr-user ${it.stopping ? 'stopping' : ''} ${it.queued ? 'queued' : ''}`}>
      {it.voice && (
        <Tooltip text="Spoken">
          <span className="tr-mic" role="img" aria-label="Spoken">
            <Icon name="mic" small />
          </span>
        </Tooltip>
      )}
      <UserText id={it.id} text={it.text} />
      {it.stopping && (
        <span className="tr-stop">
          <Icon name="loading" small spin />
          {`Stopping ${label} to send this`}
        </span>
      )}
      {it.queued && (
        <QueuedActs
          onDelete={it.midTurn ? undefined : () => unqueue(it.id)}
          onEdit={
            it.midTurn
              ? undefined
              : () => {
                  unqueue(it.id);
                  insertText(it.text);
                }
          }
          onSend={() => sendNow(it.id)}
        />
      )}
      {!it.stopping && !it.queued && !readOnly && (
        <span className="tr-acts">
          {it.at > 0 && (
            <Tooltip text={new Date(it.at).toLocaleString()}>
              <span className="tr-sent">{sentAt(it.at, Date.now())}</span>
            </Tooltip>
          )}
          <IconButton icon="reply" label="Use again" onClick={() => insertText(it.text)} />
        </span>
      )}
    </div>
  );
}
