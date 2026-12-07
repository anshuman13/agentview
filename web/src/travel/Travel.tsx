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
  MoreMenu,
  PageHeader,
  SettingsRow,
  TimelineRow,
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
  tripFacts,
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
  nextTrip,
  receiptFiles,
  receiptAmount,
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

function TripRow({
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
  const c = tripFacts(trip, receipts, day);
  return (
    <ListRow
      size="nav"
      className={cx('tv-row', drop.over && 'tv-drop')}
      style={zoomed ? { viewTransitionName: ZOOM } : undefined}
      icon={<Icon name="briefcase" />}
      label={trip.name}
      description={tripMeta(trip, c)}
      trailing={c.stateText && <span className={cx('tv-state', c.state)}>{c.stateText}</span>}
      onClick={onOpen}
      tabIndex={0}
      {...drop.props}
    />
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
    <TripRow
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
          <div className="ui-group">{rows.map(row)}</div>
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
          {archivedOpen && <div className="ui-group">{archived.map(row)}</div>}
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
      <div className="ui-group">
        <div className="ui-fields">
          <TextField
            bare
            multiline
            className="tv-notes"
            rows={8}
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
            {g.items.map((i, n) => (
              <TimelineRow
                key={i.id}
                time={i.start || 'All day'}
                icon={KIND_ICONS[i.kind]}
                title={i.title}
                meta={itemMeta(i) || undefined}
                selected={i.id === next?.id}
                last={n === g.items.length - 1}
                onClick={() => onOpen(i)}
              />
            ))}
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

// A tap flips the row at once and back when the save fails.
function Checklist({ trip }: { trip: Trip }) {
  const [flipped, setFlipped] = useState<Record<string, boolean>>({});
  useEffect(() => setFlipped({}), [trip.checklist]);
  const items = (trip.checklist ?? []).map((c): CheckItem => ({ ...c, done: flipped[c.id] ?? c.done }));
  if (!items.length) return <EmptyState look="line" size="sm" title="No checklist for this trip" />;
  const flip = (c: CheckItem) => {
    setFlipped((f) => ({ ...f, [c.id]: !c.done }));
    setCheck(trip.id, c.id, !c.done).catch(() => {
      setFlipped((f) => ({ ...f, [c.id]: c.done }));
      toast('Could not save the checklist');
    });
  };
  return (
    <section>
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

type TripPage = 'Checklist' | 'Receipts' | 'Notes';

function ReceiptList({
  receipts,
  uploading,
  onOpen,
}: {
  receipts: Receipt[];
  uploading: number;
  onOpen: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const sorted = [...receipts].sort((a, b) => b.addedAt - a.addedAt);
  const rows = all ? sorted : sorted.slice(0, FOLD);
  return (
    <section>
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
              description={receiptMeta(r) || undefined}
              trailing={<span className="tv-amount">{receiptAmount(r)}</span>}
              onClick={() => onOpen(r.id)}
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
  );
}

function TripOverview({
  trip,
  receipts,
  uploading,
  onItem,
  onPage,
}: {
  trip: Trip;
  receipts: Receipt[];
  uploading: number;
  onItem: (item: PlanItem | 'new') => void;
  onPage: (page: TripPage) => void;
}) {
  const openChecks = (trip.checklist ?? []).filter((c) => !c.done).length;
  return (
    <>
      {tripDates(trip) && (
        <p className="tv-sub">
          {tripDates(trip)} ·{' '}
          <span className={tripState(trip, today()) === 'now' ? 'tv-now' : undefined}>
            {tripStateText(trip, today())}
          </span>
        </p>
      )}
      <Itinerary trip={trip} onAdd={() => onItem('new')} onOpen={onItem} />
      <div className="ui-group tv-pages">
        <SettingsRow label="Checklist" value={openChecks || undefined} onClick={() => onPage('Checklist')} />
        <SettingsRow
          label="Receipts"
          value={uploading ? `Uploading ${uploading}…` : totalsText(receipts) || receipts.length || undefined}
          onClick={() => onPage('Receipts')}
        />
        <SettingsRow label="Notes" hint={trip.notes.split('\n')[0] || undefined} onClick={() => onPage('Notes')} />
      </div>
    </>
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
  const [page, setPage] = useState<TripPage | null>(null);
  const [editing, setEditing] = useState(false);
  const [homing, setHoming] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [uploading, setUploading] = useState(0);
  const [item, setItem] = useState<PlanItem | 'new' | null>(null);
  const sorted = [...receipts].sort((a, b) => b.addedAt - a.addedAt);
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
  const pick = (run: () => void) => () => {
    setMenu(false);
    run();
  };
  const summary = () =>
    [
      `${trip.name} (${tripDates(trip)})`,
      ...sorted.map((r) => `- ${[receiptMeta(r), receiptAmount(r)].filter(Boolean).join(' · ')} ${r.merchant}`.trim()),
      `Total: ${totalsText(receipts) || 'none'}`,
    ].join('\n');

  return (
    <div className={cx('tv-trip', drop.over && 'tv-drop')} {...drop.props}>
      {drop.over && <DropHint />}
      <PageHeader
        lead={<IconButton icon="arrow-left" label="Back" onClick={page ? () => setPage(null) : onBack} />}
        title={page ?? trip.name}
        actions={
          <MoreMenu open={menu} setOpen={setMenu}>
            <MenuItem icon="device-camera" onClick={pick(cap.takePhoto)}>
              Take photo
            </MenuItem>
            <MenuItem icon="add" onClick={pick(cap.addFiles)}>
              Add files
            </MenuItem>
            <MenuItem
              icon="sparkle"
              onClick={pick(() => ask(tripAsk(trip, receipts, home), tripKind(trip) === 'work' ? 'work' : 'personal'))}
            >
              Ask Claude
            </MenuItem>
            <MenuItem icon="home" onClick={pick(() => setHoming(true))}>
              Home address
            </MenuItem>
            <MenuItem icon="edit" onClick={pick(() => setEditing(true))}>
              Edit trip
            </MenuItem>
            <MenuItem icon="cloud-download" href={exportUrl(trip.id)} onClick={() => setMenu(false)}>
              Export receipts (CSV)
            </MenuItem>
            <MenuItem
              icon="copy"
              onClick={pick(() =>
                copyText(summary()).then(
                  () => toast('Summary copied'),
                  () => toast('Copy failed'),
                ),
              )}
            >
              Copy summary
            </MenuItem>
            <MenuItem
              icon="trash"
              danger
              onClick={pick(() =>
                setConfirm({
                  title: `Delete ${trip.name}?`,
                  detail: 'Its receipts and their files are deleted too.',
                  action: 'Delete',
                  run: async () => {
                    await deleteTrip(trip.id);
                    onBack();
                    await reload();
                  },
                }),
              )}
            >
              Delete trip
            </MenuItem>
          </MoreMenu>
        }
      />
      {cap.inputs}

      {!page && (
        <TripOverview trip={trip} receipts={receipts} uploading={uploading} onItem={setItem} onPage={setPage} />
      )}

      {page === 'Checklist' && <Checklist trip={trip} />}

      {page === 'Receipts' && <ReceiptList receipts={receipts} uploading={uploading} onOpen={setOpen} />}

      {page === 'Notes' && <NotesField trip={trip} onSaved={() => void reload()} />}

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
  const [listed, setListed] = useState(false);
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
  // With no trip picked, the page opens on the current or next dated trip until Back shows the list.
  const shownId = open ?? (listed || !data ? null : nextTrip(data.trips, today())?.id);
  const trip = data?.trips.find((t) => t.id === shownId);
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
    if (shownId) flushSync(() => setZoomed(shownId));
    setListed(true);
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
          key={trip.id}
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
      <EmptyState look="line" title="No trips yet. Add one, find one in your calendar, or drop a receipt." />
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
          {slot && data && !trip && createPortal(actions, slot)}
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
