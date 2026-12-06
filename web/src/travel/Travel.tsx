import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';

import { loadErrorText } from '../../../shared/chat/loadError';
import { errText } from '../../../shared/util';
import {
  Confirm,
  type ConfirmRequest,
  Button,
  IconButton,
  EmptyState,
  ListRow,
  Menu,
  MenuItem,
  Pressable,
  sectionCount,
  SectionHeader,
  ShowAll,
  Skeleton,
  TextField,
  toast,
} from '../ui';
import { Icon } from '../ui/Icon';
import { ask } from '../hub/ask/data/ask';
import { copyText, cx, plural, useSlot, zoom } from '../ui/util';
import {
  groupPlan,
  KIND_ICONS,
  nextItem,
  scanText,
  splitTrips,
  totalsText,
  tripAsk,
  tripCard,
  tripKind,
  tripState,
  tripStateText,
  type CheckItem,
  type PlanItem,
  type Receipt,
  type Trip,
} from '../../../shared/finance/travel';
import { deleteTrip, exportUrl, receiptUrl, saveTrip, scanCalendar, setCheck, uploadReceipt } from './travelApi';
import {
  dayLabel,
  isImage,
  itemMeta,
  localNow,
  receiptFiles,
  receiptMeta,
  shrink,
  tripDates,
  tripMeta,
} from './travelLogic';
import { HomeSheet, PlanItemSheet, ReceiptSheet, TripSheet } from './TravelSheets';
import { useFileDrop } from '../ui/hooks/useFileDrop';
import { useTravel } from './useTravel';
import '../styles/features/wiki.css';
import '../styles/features/meetings.css';
import '../styles/features/travel.css';

const FOLD = 5;
const today = () => new Date().toLocaleDateString('sv-SE');
const loadError = (e: unknown) => loadErrorText(errText(e));

// The hidden file inputs for taking a photo, choosing photos and choosing files; the buttons click them.
function useCapture(onPick: (list: FileList | null) => void) {
  const camera = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const change = (e: ChangeEvent<HTMLInputElement>) => {
    onPick(e.target.files);
    e.target.value = '';
  };
  const inputs = (
    <>
      <TextField bare ref={camera} hidden type="file" accept="image/*" capture="environment" onChange={change} />
      <TextField bare ref={photos} hidden type="file" multiple accept="image/*" onChange={change} />
      <TextField
        bare
        ref={files}
        hidden
        type="file"
        multiple
        accept="image/*,application/pdf,.pdf,.heic"
        onChange={change}
      />
    </>
  );
  return {
    inputs,
    takePhoto: () => camera.current?.click(),
    addPhotos: () => photos.current?.click(),
    addFiles: () => files.current?.click(),
  };
}

type Capture = ReturnType<typeof useCapture>;

function CaptureTile({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <Pressable type="button" className="tv-tile" onClick={onClick}>
      <span className="tint tv-tile-icon">
        <Icon name={icon} />
      </span>
      {label}
    </Pressable>
  );
}

function CaptureRow({ cap }: { cap: Capture }) {
  return (
    <div className="tv-add">
      <CaptureTile icon="device-camera" label="Take photo" onClick={cap.takePhoto} />
      <CaptureTile icon="add" label="Add files" onClick={cap.addFiles} />
    </div>
  );
}

// The list's two controls: "Add from" (a menu of Find in calendar, Take photo and Add files) and the primary New trip.
// A calendar scan only disables its own item, so a photo or file can still be added while it runs.
function TravelActions({
  cap,
  finding,
  onFind,
  onNew,
}: {
  cap: Capture;
  finding: boolean;
  onFind: () => void;
  onNew: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const pick = (run: () => void) => () => {
    close();
    run();
  };
  return (
    <>
      <Button
        ref={trigger}
        small
        className="tv-add-from"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {finding ? 'Reading calendar…' : 'Add from'}
        <Icon name="chevron-down" small />
      </Button>
      {open && (
        <Menu trigger={trigger} onClose={close}>
          <MenuItem icon="calendar" disabled={finding} onClick={pick(onFind)}>
            Find in calendar
          </MenuItem>
          <MenuItem icon="device-camera" onClick={pick(cap.takePhoto)}>
            Take photo
          </MenuItem>
          <MenuItem icon="add" onClick={pick(cap.addFiles)}>
            Add files
          </MenuItem>
        </Menu>
      )}
      <Button variant="primary" small icon="add" onClick={onNew}>
        New trip
      </Button>
    </>
  );
}

const ZOOM = 'tv-zoom';

const RECEIPT_DROP = { accept: receiptFiles, onRefused: () => toast('Only images and PDFs can be added as receipts') };
const DropHint = () => (
  <div className="tv-drop-hint" role="status">
    <Icon name="cloud-upload" />
    Drop images or PDFs to add receipts
  </div>
);

function TripCard({
  trip,
  receipts,
  day,
  zoomed,
  onOpen,
  onDrop,
}: {
  trip: Trip;
  receipts: Receipt[];
  day: string;
  zoomed: boolean;
  onOpen: () => void;
  onDrop: (files: File[]) => void;
}) {
  const drop = useFileDrop(onDrop, RECEIPT_DROP);
  const c = tripCard(trip, receipts, day);
  return (
    <Pressable
      className={cx('tile', 'tv-card', drop.over && 'tv-drop')}
      style={zoomed ? { viewTransitionName: ZOOM } : undefined}
      onClick={onOpen}
      {...drop.props}
    >
      <span className="tile-cover">
        {c.cover ? (
          <img src={receiptUrl(c.cover)} alt="" loading="lazy" />
        ) : (
          <span className="tv-strip">
            <Icon name="briefcase" />
          </span>
        )}
      </span>
      <span className="tile-title">{trip.name}</span>
      <span className="tile-meta">{tripMeta(trip, c)}</span>
      {c.stateText && <span className={cx('tv-state', c.state)}>{c.stateText}</span>}
    </Pressable>
  );
}

function TripList({
  trips,
  receipts,
  filing,
  cap,
  zoomed,
  archivedOpen,
  onArchived,
  onOpen,
  onDrop,
}: {
  trips: Trip[];
  receipts: Receipt[];
  filing: number;
  cap: Capture;
  zoomed: string | null;
  archivedOpen: boolean;
  onArchived: () => void;
  onOpen: (id: string) => void;
  onDrop: (files: File[], tripId: string) => void;
}) {
  const [all, setAll] = useState(false);
  const day = today();
  const { active, archived } = splitTrips(trips, day);
  const rows = all ? active : active.slice(0, FOLD);
  const row = (t: Trip) => (
    <TripCard
      key={t.id}
      trip={t}
      receipts={receipts.filter((r) => r.tripId === t.id)}
      day={day}
      zoomed={t.id === zoomed}
      onOpen={() => onOpen(t.id)}
      onDrop={(files) => onDrop(files, t.id)}
    />
  );
  return (
    <div className="tv-trip">
      {cap.inputs}
      {filing > 0 && (
        <div className="ui-group">
          <ListRow
            size="nav"
            icon={
              <span className="tv-thumb tv-file">
                <Icon name="loading" spin />
              </span>
            }
            label={`Adding ${plural(filing, 'receipt')}…`}
          />
        </div>
      )}
      <section>
        <SectionHeader label="Trips" count={sectionCount(active.length)} />
        {active.length ? (
          <div className="tile-grid">{rows.map(row)}</div>
        ) : (
          <EmptyState look="line" title="No upcoming trips" />
        )}
        {rows.length < active.length && (
          <ShowAll count={active.length} className="ov-more" onClick={() => setAll(true)} />
        )}
      </section>
      {archived.length > 0 && (
        <section>
          <SectionHeader label="Archived" count={archived.length} open={archivedOpen} onToggle={onArchived} />
          {archivedOpen && <div className="tile-grid">{archived.map(row)}</div>}
        </section>
      )}
    </div>
  );
}

function Thumb({ r }: { r: Receipt }) {
  return isImage(r) ? (
    <img className="tv-thumb" src={receiptUrl(r.id)} alt="" loading="lazy" />
  ) : (
    <span className="tv-thumb tv-file">
      <Icon name={r.mime === 'application/pdf' ? 'file-pdf' : 'file'} />
    </span>
  );
}

function NotesField({ trip, onSaved }: { trip: Trip; onSaved: () => void }) {
  const [text, setText] = useState(trip.notes);
  useEffect(() => setText(trip.notes), [trip.id, trip.notes]);
  const save = () => {
    if (text === trip.notes) return;
    saveTrip({ id: trip.id, name: trip.name, from: trip.from, to: trip.to, notes: text }).then(onSaved, (e) =>
      toast(`Notes not saved: ${loadError(e)}`),
    );
  };
  const leave = useRef(save);
  leave.current = save;
  useEffect(() => () => leave.current(), []);
  return (
    <section>
      <SectionHeader label="Notes" />
      <div className="ui-group">
        <div className="ui-fields">
          <TextField
            bare
            multiline
            className="tv-notes"
            rows={3}
            aria-label="Trip notes"
            placeholder="Booking codes, addresses"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={save}
          />
        </div>
      </div>
    </section>
  );
}

function Itinerary({ trip, onAdd, onOpen }: { trip: Trip; onAdd: () => void; onOpen: (item: PlanItem) => void }) {
  const plan = trip.plan ?? [];
  const day = today();
  const next = tripState(trip, day) === 'now' ? nextItem(plan, localNow()) : undefined;
  return (
    <section>
      <SectionHeader
        label="Itinerary"
        count={sectionCount(plan.length)}
        meta={
          <Button small icon="add" onClick={onAdd}>
            Add item
          </Button>
        }
      />
      {plan.length ? (
        groupPlan(plan).map((g) => (
          <div key={g.day}>
            <SectionHeader label={dayLabel(g.day, day)} />
            <div className="ui-group">
              {g.items.map((i) => (
                <ListRow
                  size="nav"
                  key={i.id}
                  className={cx('tv-item', i.id === next?.id && 'tv-next')}
                  icon={
                    <>
                      <span className={cx('tv-when', !i.start && 'all')}>
                        <span>{i.start || 'All day'}</span>
                        {i.end && <span>{i.end}</span>}
                      </span>
                      <Icon name={KIND_ICONS[i.kind]} />
                    </>
                  }
                  label={i.title}
                  description={itemMeta(i)}
                  onClick={() => onOpen(i)}
                  tabIndex={0}
                />
              ))}
            </div>
          </div>
        ))
      ) : (
        <EmptyState
          look="line"
          size="sm"
          icon="calendar"
          title="No plan yet"
          hint="Find in calendar fills it in, or add an item"
        />
      )}
    </section>
  );
}

// The count is the open items; a tap flips the row at once and back when the save fails.
function Checklist({ trip }: { trip: Trip }) {
  const [flipped, setFlipped] = useState<Record<string, boolean>>({});
  useEffect(() => setFlipped({}), [trip.checklist]);
  const items = (trip.checklist ?? []).map((c): CheckItem => ({ ...c, done: flipped[c.id] ?? c.done }));
  if (!items.length) return null;
  const flip = (c: CheckItem) => {
    setFlipped((f) => ({ ...f, [c.id]: !c.done }));
    setCheck(trip.id, c.id, !c.done).catch(() => {
      setFlipped((f) => ({ ...f, [c.id]: c.done }));
      toast('Could not save the checklist');
    });
  };
  return (
    <section>
      <SectionHeader label="Checklist" count={sectionCount(items.filter((c) => !c.done).length)} />
      <div className="ui-group">
        {items.map((c) => (
          <ListRow
            size="nav"
            key={c.id}
            className={cx('tv-check', c.done && 'done')}
            icon={<Icon name={c.done ? 'check' : 'circle-outline'} />}
            label={c.text}
            aria-pressed={c.done}
            onClick={() => flip(c)}
            tabIndex={0}
          />
        ))}
      </div>
    </section>
  );
}

function TripView({
  trip,
  receipts,
  home,
  onBack,
  reload,
}: {
  trip: Trip;
  receipts: Receipt[];
  home: string;
  onBack: () => void;
  reload: () => Promise<void>;
}) {
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [homing, setHoming] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [uploading, setUploading] = useState(0);
  const [all, setAll] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const [item, setItem] = useState<PlanItem | 'new' | null>(null);
  const sorted = [...receipts].sort((a, b) => b.addedAt - a.addedAt);
  const rows = all ? sorted : sorted.slice(0, FOLD);
  const receipt = receipts.find((r) => r.id === open);

  const add = async (list: FileList | File[] | null) => {
    const picked = [...(list ?? [])];
    if (!picked.length) return;
    setUploading((n) => n + picked.length);
    for (const f of picked) {
      try {
        const { blob, name } = await shrink(f);
        await uploadReceipt(trip.id, blob, name);
      } catch (e) {
        toast(`${f.name} not added: ${loadError(e)}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    void reload();
  };
  const cap = useCapture((list) => void add(list));
  const drop = useFileDrop((files) => void add(files), RECEIPT_DROP);
  const summary = () =>
    [
      `${trip.name} (${tripDates(trip)})`,
      ...sorted.map((r) => `- ${receiptMeta(r)} ${r.merchant}`.trim()),
      `Total: ${totalsText(receipts) || 'none'}`,
    ].join('\n');

  return (
    <div className={cx('tv-trip', drop.over && 'tv-drop')} {...drop.props}>
      {drop.over && <DropHint />}
      <div className="tv-head">
        <IconButton icon="arrow-left" label="Back" onClick={onBack} />
        <div className="tv-title">
          <h2 tabIndex={-1}>{trip.name}</h2>
          {tripDates(trip) && (
            <span className="tv-sub">
              {tripDates(trip)} ·{' '}
              <span className={tripState(trip, today()) === 'now' ? 'tv-now' : undefined}>
                {tripStateText(trip, today())}
              </span>
            </span>
          )}
        </div>
        <span className="ov-more">
          <IconButton
            ref={more}
            icon="kebab-horizontal"
            label="More"
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          />
          {menu && (
            <Menu trigger={more} onClose={() => setMenu(false)}>
              <MenuItem
                icon="sparkle"
                onClick={() => {
                  setMenu(false);
                  ask(tripAsk(trip, receipts, home), tripKind(trip) === 'work' ? 'work' : 'personal');
                }}
              >
                Ask Claude
              </MenuItem>
              <MenuItem
                icon="home"
                onClick={() => {
                  setMenu(false);
                  setHoming(true);
                }}
              >
                Home address
              </MenuItem>
              <MenuItem
                icon="edit"
                onClick={() => {
                  setMenu(false);
                  setEditing(true);
                }}
              >
                Edit trip
              </MenuItem>
              <MenuItem icon="cloud-download" href={exportUrl(trip.id)} onClick={() => setMenu(false)}>
                Export receipts (CSV)
              </MenuItem>
              <MenuItem
                icon="copy"
                onClick={() => {
                  setMenu(false);
                  copyText(summary()).then(
                    () => toast('Summary copied'),
                    () => toast('Copy failed'),
                  );
                }}
              >
                Copy summary
              </MenuItem>
              <MenuItem
                icon="trash"
                danger
                onClick={() => {
                  setMenu(false);
                  setConfirm({
                    title: `Delete ${trip.name}?`,
                    detail: 'Its receipts and their files are deleted too.',
                    action: 'Delete',
                    run: async () => {
                      await deleteTrip(trip.id);
                      onBack();
                      await reload();
                    },
                  });
                }}
              >
                Delete trip
              </MenuItem>
            </Menu>
          )}
        </span>
      </div>

      <CaptureRow cap={cap} />
      {cap.inputs}

      <Itinerary trip={trip} onAdd={() => setItem('new')} onOpen={setItem} />

      <Checklist trip={trip} />

      <section>
        <SectionHeader label="Receipts" count={sectionCount(receipts.length)} />
        {receipts.length || uploading ? (
          <div className="ui-group">
            {uploading > 0 && (
              <ListRow
                size="nav"
                icon={
                  <span className="tv-thumb tv-file">
                    <Icon name="loading" spin />
                  </span>
                }
                label={`Uploading ${uploading}…`}
              />
            )}
            {rows.map((r) => (
              <ListRow
                size="nav"
                key={r.id}
                icon={<Thumb r={r} />}
                label={r.merchant || r.name}
                description={receiptMeta(r)}
                onClick={() => setOpen(r.id)}
                tabIndex={0}
              />
            ))}
          </div>
        ) : (
          <EmptyState
            look="line"
            size="sm"
            icon="file-media"
            title="No receipts yet"
            hint="Take a photo or add a PDF; Claude fills in the amount"
          />
        )}
        {rows.length < sorted.length && (
          <ShowAll count={sorted.length} className="ov-more" onClick={() => setAll(true)} />
        )}
        {receipts.length > 0 && <div className="tv-total">Total {totalsText(receipts) || 'none yet'}</div>}
      </section>

      <NotesField trip={trip} onSaved={() => void reload()} />

      {item && (
        <PlanItemSheet
          key={item === 'new' ? 'new' : item.id}
          trip={trip}
          item={item === 'new' ? undefined : item}
          today={today()}
          onClose={() => setItem(null)}
          onSaved={() => void reload()}
        />
      )}
      {receipt && (
        <ReceiptSheet
          key={`${receipt.id}-${receipt.read}`}
          receipt={receipt}
          onClose={() => setOpen(null)}
          onSaved={reload}
        />
      )}
      {editing && (
        <TripSheet
          trip={trip}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            void reload();
          }}
        />
      )}
      {homing && (
        <HomeSheet
          home={home}
          onClose={() => setHoming(false)}
          onSaved={() => {
            setHoming(false);
            void reload();
          }}
        />
      )}
      {confirm && <Confirm {...confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}

export function Travel({ shown }: { shown: boolean }) {
  const { data, error, reload } = useTravel(shown);
  const [open, setOpen] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState<string | null>(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [finding, setFinding] = useState(false);
  const [filing, setFiling] = useState(0);
  const [held, setHeld] = useState<File[]>([]);
  const trips = useRef<Trip[]>([]);
  trips.current = data?.trips ?? [];
  const fileFiles = (picked: File[], tripId: string) => {
    setFiling((n) => n + picked.length);
    void Promise.all(
      picked.map(async (f) => {
        try {
          const { blob, name } = await shrink(f);
          const r = await uploadReceipt(tripId, blob, name);
          toast(
            `Added to ${trips.current.find((t) => t.id === r.tripId)?.name ?? 'a trip'}${r.read === 'failed' ? ', could not read it' : ''}`,
          );
        } catch (e) {
          toast(`Receipt not added: ${loadError(e)}`);
        } finally {
          setFiling((n) => n - 1);
        }
      }),
    ).then(reload);
  };
  const fileFromList = (list: FileList | File[] | null) => {
    const picked = [...(list ?? [])];
    if (!picked.length) return;
    if (trips.current.length) return fileFiles(picked, '');
    setHeld(picked);
    setAdding(true);
  };
  const cap = useCapture(fileFromList);
  const saved = (t: Trip) => {
    setAdding(false);
    if (held.length) fileFiles(held, t.id);
    setHeld([]);
    void reload().then(() => setOpen(t.id));
  };
  const findTrips = () => {
    setFinding(true);
    scanCalendar()
      .then(
        (r) => {
          toast(scanText(r.added, r.updated));
          return reload();
        },
        (e) => toast(`Calendar not read: ${loadError(e)}`),
      )
      .finally(() => setFinding(false));
  };
  const actions = <TravelActions cap={cap} finding={finding} onFind={findTrips} onNew={() => setAdding(true)} />;
  const slot = useSlot('page-travel-extra');
  const trip = data?.trips.find((t) => t.id === open);
  const drop = useFileDrop(fileFromList, { ...RECEIPT_DROP, enabled: !!data && !trip });
  const scroller = useRef<HTMLDivElement>(null);
  const listTop = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = trip ? 0 : listTop.current;
    if (trip) scroller.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    else opener.current?.focus({ preventScroll: true });
  }, [!!trip]);
  // A deleted trip's card is gone once the list reloads, so focus moves to the first card.
  useEffect(() => {
    if (trip || !opener.current || opener.current.isConnected || document.activeElement !== document.body) return;
    opener.current = null;
    scroller.current?.querySelector<HTMLElement>('.tv-card')?.focus({ preventScroll: true });
  }, [data, trip]);
  const openTrip = (id: string) => {
    listTop.current = scroller.current?.scrollTop ?? 0;
    opener.current = document.activeElement as HTMLElement | null;
    flushSync(() => setZoomed(id));
    zoom(() => setOpen(id));
  };
  const closeTrip = () => {
    if (open) flushSync(() => setZoomed(open));
    zoom(() => setOpen(null));
  };
  const list = data?.trips.length ? (
    <div className="tv-list" hidden={!!trip}>
      <TripList
        trips={data.trips}
        receipts={data.receipts}
        filing={filing}
        cap={cap}
        zoomed={zoomed}
        archivedOpen={archivedOpen}
        onArchived={() => setArchivedOpen(!archivedOpen)}
        onOpen={openTrip}
        onDrop={fileFiles}
      />
    </div>
  ) : null;
  const body = list ? (
    <>
      {trip && (
        <TripView
          trip={trip}
          receipts={data!.receipts.filter((r) => r.tripId === trip.id)}
          home={data!.home ?? ''}
          onBack={closeTrip}
          reload={reload}
        />
      )}
      {list}
    </>
  ) : data ? (
    <>
      {cap.inputs}
      <EmptyState
        icon="briefcase"
        area="travel"
        title="No upcoming trips"
        hint="Add a trip, find one in your calendar, or start with a receipt"
        action={<div className="tv-start-actions">{actions}</div>}
      />
    </>
  ) : error ? (
    <EmptyState
      look="line"
      size="sm"
      icon="briefcase"
      title="Could not load trips"
      hint={error}
      action={
        <Button small onClick={() => void reload()}>
          Retry
        </Button>
      }
    />
  ) : (
    <Skeleton />
  );
  return (
    <div className="wk">
      <div className="wk-scroll" ref={scroller}>
        <div className={cx('mt-page tv-page', drop.over && 'tv-drop')} {...drop.props}>
          {drop.over && <DropHint />}
          {slot && list && !trip && createPortal(actions, slot)}
          {body}
          {adding && (
            <TripSheet
              onClose={() => {
                setAdding(false);
                setHeld([]);
              }}
              onSaved={saved}
            />
          )}
        </div>
      </div>
    </div>
  );
}
