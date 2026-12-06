import { useRef, useState } from 'react';
import { useAssistantStore, useAssistantTable } from '../data';
import { goalToLink } from '../data/tasks/goals';
import { captureChips, parseCapture } from '../data/tasks/quickAdd';
import { captureTask } from './captureTask';
import { cadenceLine, withRule, type Cadence } from '../data/tasks/recur';
import { pad } from '../data/dates';
import type { Profile } from '../data/sync';
import { Icon } from '../../ui/Icon';
import { Dialog, IconButton, FilterChip, Menu, Pressable, Select, TextField } from '../../ui';
import { readFlag } from '../../ui/util';
import { goalTitle } from '../../../../shared/util';
import { FILTER_LABEL, type Filter } from '../view';
import { ProfileDot } from '../ProfileDot';
import { Voice, useDictation } from '../../chat/composer/Voice';
import { hasTime, when } from './week/time';
import { REMINDS, REPEATS, composeDue, monthCells, quickDays, remindLabel, repeatLabel } from '../data/tasks/dateSheet';

type Pick = { at: number | null; cadence: Cadence; remind?: number | null };

export const PRIORITIES: [number, string][] = [
  [3, 'High'],
  [2, 'Medium'],
  [1, 'Low'],
  [0, 'No'],
];
export { REMINDS };
export const tagList = (tags: string | null | undefined) => (tags ?? '').split(/\s+/).filter(Boolean);

// A flag coloured by priority, like TickTick's.
export function Flag({ priority }: { priority: number | null | undefined }) {
  return (
    <svg
      aria-hidden
      className={`as-flag p${priority ?? 0}`}
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill={priority ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    >
      <path d="M5 21V4h13l-3 4.5L18 13H5" />
    </svg>
  );
}

// The repeat, tags and estimate read from the typed text, as read-only chips.
export const ParsedChips = ({ chips }: { chips: [string, string][] }) => (
  <>
    {chips.map(([icon, label]) => (
      <span key={`${icon}${label}`} className={'fb-chip on'}>
        <Icon name={icon} small />
        {label}
      </span>
    ))}
  </>
);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const startOf = (t: number) => new Date(t).setHours(0, 0, 0, 0);

// TickTick's date sheet: quick days, a month, then time and repeat rows.
export function DateSheet({
  value,
  cadence,
  reminder,
  onDone,
  onClose,
}: {
  value: Pick;
  cadence?: boolean;
  reminder?: boolean;
  onDone: (p: Pick) => void;
  onClose: () => void;
}) {
  const today = startOf(Date.now());
  const [day, setDay] = useState(value.at == null ? today : startOf(value.at));
  const [time, setTime] = useState<string | null>(
    value.at != null && hasTime(value.at)
      ? `${pad(new Date(value.at).getHours())}:${pad(new Date(value.at).getMinutes())}`
      : null,
  );
  const [repeat, setRepeat] = useState(value.cadence);
  const [remind, setRemind] = useState(value.remind ?? null);
  const [month, setMonth] = useState(() => {
    const d = new Date(day);
    return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  });
  const timeInput = useRef<HTMLInputElement>(null);
  const done = (d = day, t = time) => {
    onDone({ at: composeDue(d, t), cadence: repeat, remind });
    onClose();
  };
  const now = new Date();
  const m = new Date(month);
  const cells = monthCells(month);
  const shift = (n: number) => setMonth(new Date(m.getFullYear(), m.getMonth() + n, 1).getTime());
  return (
    <Dialog bare title="Date" onClose={onClose} className="as-date">
      <div className="as-date-head">
        <IconButton icon="close" label="Cancel" onClick={onClose} />
        <span>Date</span>
        <IconButton icon="check" label="Done" className="as-date-ok" onClick={() => done()} />
      </div>
      <div className="as-date-quick">
        {quickDays(now).map((q) => (
          <Pressable key={q.label} onClick={() => done(q.day, q.time ?? time)}>
            <Icon name={q.icon} />
            <span>{q.label}</span>
          </Pressable>
        ))}
      </div>
      <div className="as-date-month">
        <span>
          {m.toLocaleDateString([], {
            month: 'long',
            year: m.getFullYear() === now.getFullYear() ? undefined : 'numeric',
          })}
        </span>
        <IconButton icon="chevron-left" label="Previous month" onClick={() => shift(-1)} />
        <IconButton icon="chevron-right" label="Next month" onClick={() => shift(1)} />
      </div>
      <div className="as-date-grid" role="grid">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <span key={i} className="as-date-dow">
            {d}
          </span>
        ))}
        {cells.map((t, i) =>
          t == null ? (
            <span key={i} />
          ) : (
            <Pressable
              key={i}
              className={`${t === day ? 'on' : ''}${t === today ? ' today' : ''}${t < today ? ' past' : ''}`}
              aria-pressed={t === day}
              aria-label={new Date(t).toDateString()}
              onClick={() => {
                setDay(t);
              }}
            >
              {new Date(t).getDate()}
            </Pressable>
          ),
        )}
      </div>
      <div className="as-date-rows">
        <label className="as-date-row">
          <Icon name="clock" />
          <span>Time</span>
          <em>{time ?? 'None'}</em>
          {time ? (
            <IconButton
              icon="close"
              label="Clear time"
              onClick={(e) => {
                e.preventDefault();
                setTime(null);
              }}
            />
          ) : (
            <Icon name="chevron-right" small />
          )}
          <TextField
            bare
            ref={timeInput}
            type="time"
            value={time ?? ''}
            onChange={(e) => setTime(e.target.value || null)}
            onClick={(e) => {
              try {
                e.currentTarget.showPicker();
              } catch {
                /* opens on focus */
              }
            }}
          />
        </label>
        {reminder && (
          <label className="as-date-row">
            <Icon name="bell" />
            <span>Reminder</span>
            <em>{remindLabel(remind)}</em>
            <Icon name="chevron-right" small />
            <Select
              bare
              value={String(remind)}
              aria-label="Reminder"
              onChange={(e) => setRemind(e.target.value === 'null' ? null : Number(e.target.value))}
            >
              {REMINDS.map(([v, l]) => (
                <option key={l} value={String(v)}>
                  {l}
                </option>
              ))}
            </Select>
          </label>
        )}
        {cadence && (
          <label className="as-date-row">
            <Icon name="sync" />
            <span>Repeat</span>
            <em>{repeatLabel(repeat)}</em>
            <Icon name="chevron-right" small />
            <Select bare value={repeat} aria-label="Repeat" onChange={(e) => setRepeat(e.target.value as Cadence)}>
              {REPEATS.map(([c, l]) => (
                <option key={c} value={c}>
                  {l}
                </option>
              ))}
            </Select>
          </label>
        )}
      </div>
    </Dialog>
  );
}

// TickTick's quick add: a bottom sheet with title, description, date and list, and a send button.
export function AddSheet({
  filter,
  voice,
  goal,
  onClose,
}: {
  filter: Filter;
  voice?: number;
  goal?: string;
  onClose: () => void;
}) {
  const store = useAssistantStore();
  const items = useAssistantTable('items');
  const [goalId, setGoalId] = useState(goal);
  const linked = goalToLink(items, goalId, Date.now());
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [pick, setPick] = useState<Pick | null>(null);
  const [dating, setDating] = useState(false);
  const [priority, setPriority] = useState(0);
  const [flagging, setFlagging] = useState(false);
  const [picked, setPicked] = useState<Profile | null>(null);
  const dictate = useDictation(title, setTitle);
  const busy = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const flagBtn = useRef<HTMLButtonElement>(null);
  const profile: Profile =
    linked?.profile ??
    (filter !== 'all' ? filter : (picked ?? (readFlag('assistant-personal', false) ? 'personal' : 'work')));
  const typed = title.trim();
  const parsed = parseCapture(typed, new Date(), pick?.at);
  const chips = captureChips(parsed);
  const typedDue = pick ? null : parsed.at;
  const add = async () => {
    if (!typed || busy.current) return;
    busy.current = true;
    const { title: name, at, tags, repeat } = parsed;
    const rule = pick && pick.cadence !== 'never' && pick.cadence !== 'custom' ? cadenceLine(pick.cadence, at) : null;
    const body = withRule(notes.trim(), repeat ?? rule);
    const extra = {
      ...(priority && { priority }),
      ...(tags.length && { tags: tags.join(' ') }),
      ...(pick?.remind != null && { remind: pick.remind }),
      ...(linked && { goal: linked.id }),
    };
    if (await captureTask(store, body ? `${name}\n${body}` : name, profile, at, extra)) {
      setTitle('');
      setNotes('');
      setPick(null);
      setPriority(0);
      field.current?.focus();
    }
    busy.current = false;
  };
  return (
    <>
      <Dialog bare title="New task" onClose={onClose} className="as-quick">
        <TextField
          bare
          ref={field}
          autoFocus
          className="as-quick-title"
          value={title}
          placeholder="What would you like to do?"
          aria-label="New task"
          enterKeyHint="send"
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) void add();
          }}
        />
        <TextField
          bare
          className="as-quick-notes"
          value={notes}
          placeholder="Description"
          aria-label="Description"
          onChange={(e) => setNotes(e.target.value)}
        />
        {(chips.length > 0 || typedDue != null) && (
          <div className="as-quick-parsed">
            {typedDue != null && (
              <span className={'fb-chip on'}>
                <Icon name="calendar" small />
                {cap(when(typedDue))}
              </span>
            )}
            <ParsedChips chips={chips} />
          </div>
        )}
        {linked && (
          <div className="as-quick-goal">
            <FilterChip on title="Remove the goal" onClick={() => setGoalId(undefined)}>
              Goal: {goalTitle(linked)} <Icon name="close" small />
            </FilterChip>
          </div>
        )}
        <div className="as-quick-bar">
          <Pressable
            className={`as-quick-tool${pick ? ' on' : ''}`}
            aria-label="Date"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setDating(true)}
          >
            <Icon name="calendar" />
            {pick && <span>{pick.at == null ? 'Today' : cap(when(pick.at))}</span>}
            {pick && pick.cadence !== 'never' && <Icon name="sync" small />}
            {pick?.remind != null && <Icon name={pick.remind < 0 ? 'bell-slash' : 'bell'} small />}
          </Pressable>
          <span className="as-quick-flagwrap">
            <Pressable
              ref={flagBtn}
              className={`as-quick-tool${priority ? ' on' : ''}`}
              aria-label="Priority"
              aria-haspopup="menu"
              aria-expanded={flagging}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setFlagging(!flagging)}
            >
              <Flag priority={priority} />
            </Pressable>
            {flagging && (
              <Menu trigger={flagBtn} className="as-tt-menu" onClose={() => setFlagging(false)}>
                {PRIORITIES.map(([p, l]) => (
                  <Pressable
                    key={p}
                    role="menuitemradio"
                    aria-checked={p === priority}
                    className="ui-menu-item as-flag-item"
                    onClick={() => {
                      setPriority(p);
                      setFlagging(false);
                      field.current?.focus();
                    }}
                  >
                    <Flag priority={p} />
                    <span>{l} priority</span>
                  </Pressable>
                ))}
              </Menu>
            )}
          </span>
          <Pressable
            className="as-quick-tool"
            aria-label="Tag"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setTitle((t) => `${t}${t && !t.endsWith(' ') ? ' ' : ''}#`);
              field.current?.focus();
            }}
          >
            <Icon name="tag" />
          </Pressable>
          {filter === 'all' && !linked && (
            <Pressable
              className="as-quick-tool"
              aria-label={`List: ${FILTER_LABEL[profile]}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setPicked(profile === 'work' ? 'personal' : 'work')}
            >
              <ProfileDot profile={profile} />
              <span>{FILTER_LABEL[profile]}</span>
            </Pressable>
          )}
          <span className="spacer" />
          <span className="as-quick-voice">
            <Voice onText={dictate} autoStart={voice} />
          </span>
          <Pressable
            className="as-quick-send"
            aria-label="Add task"
            disabled={!typed}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void add()}
          >
            <Icon name="send" />
          </Pressable>
        </div>
      </Dialog>
      {dating && (
        <DateSheet
          value={pick ?? { at: null, cadence: 'never' }}
          cadence
          reminder
          onDone={setPick}
          onClose={() => {
            setDating(false);
            field.current?.focus();
          }}
        />
      )}
    </>
  );
}
