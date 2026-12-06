import { useState } from 'react';

import { loadErrorText } from '../../../shared/chat/loadError';
import { errText } from '../../../shared/util';
import { Dialog, Button, FilterChip, TextField, toast } from '../ui';
import { Icon } from '../ui/Icon';
import {
  CATEGORIES,
  PLAN_KINDS,
  tripState,
  type PlanItem,
  type Receipt,
  type Trip,
} from '../../../shared/finance/travel';
import { deleteReceipt, receiptUrl, saveHome, saveTrip, updateReceipt } from './travelApi';
import { isImage } from './travelLogic';

const loadError = (e: unknown) => loadErrorText(errText(e));

export function TripSheet({
  trip,
  onClose,
  onSaved,
}: {
  trip?: Trip;
  onClose: () => void;
  onSaved: (t: Trip) => void;
}) {
  const [name, setName] = useState(trip?.name ?? '');
  const [from, setFrom] = useState(trip?.from ?? '');
  const [to, setTo] = useState(trip?.to ?? '');
  const [busy, setBusy] = useState(false);
  const save = () => {
    if (!name.trim()) return;
    setBusy(true);
    saveTrip({ id: trip?.id, name, from, to: to || from }).then(onSaved, (e) => {
      toast(loadError(e));
      setBusy(false);
    });
  };
  return (
    <Dialog bare title={trip ? 'Edit trip' : 'New trip'} onClose={onClose}>
      <h2 className="tv-sheet-title">{trip ? 'Edit trip' : 'New trip'}</h2>
      <div className="ui-fields">
        <TextField
          bare
          autoFocus
          aria-label="Trip name"
          placeholder="Trip, such as Stockholm offsite"
          value={name}
          enterKeyHint="done"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
        />
        <label className="tv-date">
          From
          <TextField
            bare
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              if (!to || to < e.target.value) setTo(e.target.value);
            }}
          />
        </label>
        <label className="tv-date">
          To
          <TextField bare type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      <div className="tv-actions">
        <Button small onClick={onClose}>
          Cancel
        </Button>
        <Button small variant="primary" disabled={busy || !name.trim()} onClick={save}>
          Save
        </Button>
      </div>
    </Dialog>
  );
}

// The start address Claude plans the way to the airport from; empty clears it.
export function HomeSheet({ home, onClose, onSaved }: { home: string; onClose: () => void; onSaved: () => void }) {
  const [value, setValue] = useState(home);
  const [busy, setBusy] = useState(false);
  const save = () => {
    setBusy(true);
    saveHome(value).then(
      () => {
        toast('Home address saved');
        onSaved();
      },
      (e) => {
        toast(loadError(e));
        setBusy(false);
      },
    );
  };
  return (
    <Dialog bare title="Home address" onClose={onClose}>
      <h2 className="tv-sheet-title">Home address</h2>
      <div className="ui-fields">
        <TextField
          bare
          autoFocus
          aria-label="Home address"
          placeholder="Street, city"
          value={value}
          enterKeyHint="done"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
        />
      </div>
      <div className="tv-actions">
        <Button small onClick={onClose}>
          Cancel
        </Button>
        <Button small variant="primary" disabled={busy} onClick={save}>
          Save
        </Button>
      </div>
    </Dialog>
  );
}

const KIND_LABELS = Object.fromEntries(PLAN_KINDS.map((k) => [k, k[0].toUpperCase() + k.slice(1)]));

// Adds or edits one plan item, or deletes it; an item save sends the whole plan.
export function PlanItemSheet({
  trip,
  item,
  today,
  onClose,
  onSaved,
}: {
  trip: Trip;
  item?: PlanItem;
  today: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = useState({
    kind: item?.kind ?? 'event',
    title: item?.title ?? '',
    day: item?.day ?? (tripState(trip, today) === 'now' ? today : trip.from || today),
    start: item?.start ?? '',
    end: item?.end ?? '',
    place: item?.place ?? '',
    ref: item?.ref ?? '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const write = (plan: NonNullable<Parameters<typeof saveTrip>[0]['plan']>, done: () => void) => {
    setBusy(true);
    saveTrip({ id: trip.id, name: trip.name, from: trip.from, to: trip.to, plan }).then(
      () => {
        done();
        onSaved();
      },
      () => {
        toast('Could not save the item. Your text is still here.');
        setBusy(false);
      },
    );
  };
  const plan = trip.plan ?? [];
  const save = () => write(item ? plan.map((p) => (p.id === item.id ? { ...p, ...f } : p)) : [...plan, f], onClose);
  const remove = () =>
    write(
      plan.filter((p) => p.id !== item?.id),
      () => {
        toast('Item deleted');
        onClose();
      },
    );
  return (
    <Dialog bare title={item ? 'Edit item' : 'Add item'} onClose={onClose}>
      <h2 className="tv-sheet-title">{item ? 'Edit item' : 'Add item'}</h2>
      <div className="ui-fields">
        <div className="tv-chips" role="group" aria-label="Kind">
          {PLAN_KINDS.map((k) => (
            <FilterChip key={k} on={f.kind === k} aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>
              {KIND_LABELS[k]}
            </FilterChip>
          ))}
        </div>
        <TextField
          bare
          autoFocus
          aria-label="Title"
          placeholder="Title, such as OSL to ARN"
          value={f.title}
          onChange={set('title')}
        />
        <label className="tv-date">
          Day
          <TextField bare type="date" value={f.day} onChange={set('day')} />
        </label>
        <label className="tv-date">
          Start
          <TextField bare type="time" value={f.start} onChange={set('start')} />
        </label>
        <label className="tv-date">
          End
          <TextField bare type="time" value={f.end} onChange={set('end')} />
        </label>
        <TextField bare aria-label="Place" placeholder="Place" value={f.place} onChange={set('place')} />
        <TextField
          bare
          aria-label="Booking or flight number"
          placeholder="Booking or flight number"
          value={f.ref}
          onChange={set('ref')}
        />
      </div>
      <div className="tv-actions">
        {item ? (
          <Button small variant="danger" icon="trash" disabled={busy} onClick={remove}>
            Delete
          </Button>
        ) : (
          <Button small onClick={onClose}>
            Cancel
          </Button>
        )}
        <Button small variant="primary" disabled={busy || !f.title.trim() || !f.day} onClick={save}>
          Save
        </Button>
      </div>
    </Dialog>
  );
}

export function ReceiptSheet({
  receipt: r,
  onClose,
  onSaved,
}: {
  receipt: Receipt;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [f, setF] = useState({
    merchant: r.merchant,
    amount: r.amount == null ? '' : String(r.amount),
    currency: r.currency,
    date: r.date,
    note: r.note,
    category: r.category,
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = () => {
    setBusy(true);
    updateReceipt({ id: r.id, ...f, amount: f.amount as unknown as number }).then(
      () => onSaved().then(onClose),
      (e) => {
        toast(loadError(e));
        setBusy(false);
      },
    );
  };
  const remove = () =>
    deleteReceipt(r.id).then(
      () => {
        toast('Receipt deleted');
        onClose();
        void onSaved();
      },
      (e) => toast(loadError(e)),
    );
  return (
    <Dialog bare title="Receipt" onClose={onClose} className="tv-receipt">
      <h2 className="tv-sheet-title">
        {r.read === 'pending' ? 'Claude is reading this receipt…' : r.merchant || r.name}
      </h2>
      <a className="tv-preview" href={receiptUrl(r.id)} target="_blank" rel="noreferrer">
        {isImage(r) ? (
          <img src={receiptUrl(r.id)} alt={r.name} />
        ) : (
          <span className="tv-preview-file">
            <span className="tint tv-tile-icon" aria-hidden>
              <Icon name="file" />
            </span>
            Open {r.name}
          </span>
        )}
      </a>
      <div className="ui-fields">
        <TextField bare aria-label="Merchant" placeholder="Merchant" value={f.merchant} onChange={set('merchant')} />
        <div className="tv-pair">
          <TextField
            bare
            aria-label="Amount"
            placeholder="Amount"
            inputMode="decimal"
            value={f.amount}
            onChange={set('amount')}
          />
          <TextField
            bare
            aria-label="Currency"
            placeholder="NOK"
            maxLength={3}
            value={f.currency}
            onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })}
          />
        </div>
        <TextField bare type="date" aria-label="Date" value={f.date} onChange={set('date')} />
        <div className="tv-chips" role="group" aria-label="Category">
          {CATEGORIES.map((c) => (
            <FilterChip
              key={c}
              on={f.category === c}
              aria-pressed={f.category === c}
              onClick={() => setF({ ...f, category: c })}
            >
              {c}
            </FilterChip>
          ))}
        </div>
        <TextField
          bare
          aria-label="Note"
          placeholder="Note, such as dinner with the Bergen team"
          value={f.note}
          onChange={set('note')}
        />
      </div>
      <div className="tv-actions">
        <Button small variant="danger" icon="trash" onClick={() => void remove()}>
          Delete
        </Button>
        <Button small variant="primary" disabled={busy} onClick={save}>
          Save
        </Button>
      </div>
    </Dialog>
  );
}
