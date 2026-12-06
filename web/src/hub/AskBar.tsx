import { useEffect, useRef, useState } from 'react';
import { useAssistantStore, useCodex } from './data';
import type { Meeting } from './data/wiki/wiki';
import { ask, askText, guessProfile } from './data/ask/ask';
import { SNOOZES, isQuestion, parseWhen } from './tasks/data/engine';
import { captureChips, parseCapture } from './tasks/data/quickAdd';
import { ParsedChips } from './tasks/AddSheet';
import { withRule } from './tasks/data/recur';
import { captureTask } from './tasks/captureTask';
import type { ItemRow, Profile } from './data/sync';
import { Icon } from '../ui/Icon';
import { Button, FilterChip, Pressable, TextField, Tooltip } from '../ui';
import { Voice, useDictation } from '../chat/composer/Voice';
import { readFlag, reveal } from '../ui/util';
import { FILTER_LABEL, type Filter } from './view';
import { EVENING, PickTime, clock, muted, when } from './tasks/week/time';
import { meetingTitle } from '../../../shared/util';

type Mode = 'task' | 'ask';

const QUICK = ['In 1 hour', 'Tonight', 'Tomorrow'];
export const snoozes = (now = new Date()) => SNOOZES.filter((s) => s.label !== 'Tonight' || now.getHours() < EVENING);

export const snoozeText = (
  s: { label: string; at: (now: Date, profile?: Profile) => number },
  now = new Date(),
  profile?: Profile,
) => {
  if (s.label === 'Tomorrow' && new Date(s.at(now, profile)).getDay() === 1 && now.getDay() !== 0) return 'Mon';
  if (!s.label.startsWith('In ')) return s.label;
  const at = s.at(now);
  return `${s.label} · ${clock(at)}${muted(at) ? ' · reminder 08:00' : ''}`;
};

const marked = (text: string, spans: [number, number][]) => {
  const out: React.ReactNode[] = [];
  let i = 0;
  for (const [s, e] of spans) {
    if (s < i) continue;
    out.push(text.slice(i, s), <mark key={s}>{text.slice(s, e)}</mark>);
    i = e;
  }
  out.push(text.slice(i));
  return out;
};

type Chip = { label: string; q: string; profile?: Profile };

// One chip: prep when a meeting starts within the hour (asked in the meeting's profile), the weekly update on Thursday and Friday afternoons, otherwise the time-of-day ask.
export const recipes = (next: Meeting | undefined, now = new Date()): Chip[] => {
  const h = now.getHours();
  if (next && next.starts_at! > now.getTime() && next.starts_at! - now.getTime() < 3600_000)
    return [{ label: 'Prep next meeting', q: prepText(next), profile: next.profile }];
  if ((now.getDay() === 4 || now.getDay() === 5) && h >= 12)
    return [
      {
        label: 'Draft my weekly update',
        q: 'Draft my weekly update from what I got done this week and the meetings I was in: done, in progress, next. Short bullets.',
      },
    ];
  return [
    h < 12
      ? {
          label: 'Plan my day',
          q: 'Plan my day. Use my calendar for today and my open items, suggest an order with times and point out conflicts.',
        }
      : h < 17
        ? { label: "What's next", q: 'What should I do next? Use my calendar and my open items.' }
        : {
            label: 'Wrap up my day',
            q: 'Wrap up my day: what got done, what is still open, suggested meeting actions I have not confirmed, and my first meeting tomorrow.',
          },
  ];
};

export const prepText = (m: Meeting) =>
  `Prepare me for "${meetingTitle(m)}" at ${clock(m.starts_at!)}: who is in it, related Slack threads, Linear issues and docs, and what is still open from the last time we met.`;

export function Composer({ items, next, filter }: { items: ItemRow[]; next?: Meeting; filter: Filter }) {
  const store = useAssistantStore();
  const { meetings } = useCodex();
  const [text, setText] = useState('');
  const [mode, setMode] = useState<Mode | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [noWhen, setNoWhen] = useState(false);
  const [pick, setPick] = useState<number | null>(null);
  const [voice, setVoice] = useState(0);
  const [asking, setAsking] = useState(false);
  const [focused, setFocused] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const dictate = useDictation(text, setText);

  useEffect(() => {
    const focus = () => area.current?.focus();
    const talk = () => setVoice(Date.now());
    window.addEventListener('assistant:focus', focus);
    window.addEventListener('assistant:voice', talk);
    return () => {
      window.removeEventListener('assistant:focus', focus);
      window.removeEventListener('assistant:voice', talk);
    };
  }, []);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  const typed = text.trim();
  const m: Mode = mode ?? (isQuestion(typed) ? 'ask' : 'task');
  const fallback: Profile = readFlag('assistant-personal', false) ? 'personal' : 'work';
  const prof: Profile =
    profile ?? (filter !== 'all' ? filter : m === 'ask' ? guessProfile(typed, meetings, fallback) : fallback);
  const w = m === 'task' && !noWhen ? parseWhen(text) : null;
  const c = parseCapture(typed, new Date(), pick ?? (noWhen ? null : undefined));
  const due = m === 'task' ? c.at : null;
  const dated = due != null;

  const reset = () => {
    setText('');
    setMode(null);
    setNoWhen(false);
    setPick(null);
    setProfile(null);
    setAsking(false);
  };
  const busy = useRef(false);
  const save = async (cap: typeof c) => {
    const rule = withRule('', cap.repeat);
    if (
      await captureTask(
        store,
        rule ? `${cap.title}\n${rule}` : cap.title,
        prof,
        cap.at,
        cap.tags.length ? { tags: cap.tags.join(' ') } : {},
      )
    )
      reset();
  };
  // With no time in the text, the chips ask When? before the task is saved. A time picked from the chips is `picked`.
  const submit = async (picked?: number | null) => {
    if (!typed || busy.current) return;
    if (m === 'ask') {
      if (ask(askText(typed, prof, items, undefined, meetings), prof)) reset();
      return;
    }
    const cap = picked === undefined ? c : parseCapture(typed, new Date(), picked);
    if (cap.at == null && !noWhen && !asking) return setAsking(true);
    busy.current = true;
    await save(cap);
    busy.current = false;
  };
  const cycle = () => setMode((x) => ((x ?? m) === 'task' ? 'ask' : 'task'));
  const MODE: Record<Mode, { icon: string; label: string }> = {
    task: { icon: 'pass', label: 'Task' },
    ask: { icon: 'sparkle', label: 'Ask Claude' },
  };

  return (
    <div className="as-composer">
      {(typed || focused) && (
        <div
          className="as-chips"
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button') && document.activeElement === area.current)
              e.preventDefault();
          }}
        >
          {typed ? (
            <>
              <Button small title="A task or a question for Claude" onClick={cycle}>
                {MODE[m].label}
              </Button>
              {(m !== 'ask' || filter === 'all') && (
                <Button
                  small
                  title="Work or personal"
                  onClick={() => setProfile(prof === 'work' ? 'personal' : 'work')}
                >
                  {FILTER_LABEL[prof]}
                </Button>
              )}
              {m === 'task' && asking && !dated ? (
                <>
                  <span className="as-ask">When?</span>
                  {snoozes()
                    .filter((s) => QUICK.includes(s.label))
                    .map((s) => (
                      <Button small key={s.label} icon="clock" onClick={() => void submit(s.at(new Date(), prof))}>
                        {snoozeText(s, new Date(), prof)}
                      </Button>
                    ))}
                  <Button small onClick={() => void submit(null)}>
                    No time
                  </Button>
                  <PickTime className={'fb-chip on'} onPick={(t) => void submit(t)} />
                </>
              ) : (
                m === 'task' &&
                (dated ? (
                  <Button
                    small
                    title="Remove the time"
                    onClick={() => {
                      setPick(null);
                      setNoWhen(true);
                    }}
                  >
                    <Icon name="clock" small /> {due != null ? when(due) : 'Today'} <Icon name="close" small />
                  </Button>
                ) : (
                  <>
                    {snoozes()
                      .filter((s) => QUICK.includes(s.label))
                      .map((s) => (
                        <Button small key={s.label} icon="clock" onClick={() => setPick(s.at(new Date(), prof))}>
                          {snoozeText(s, new Date(), prof)}
                        </Button>
                      ))}
                    <PickTime className={'fb-chip on'} onPick={setPick} />
                  </>
                ))
              )}
              {m === 'task' && <ParsedChips chips={captureChips(c)} />}
            </>
          ) : (
            recipes(next).map((r) => (
              <Button
                small
                key={r.label}
                icon="sparkle"
                onClick={() => ask(askText(r.q, r.profile ?? prof, items, undefined, meetings), r.profile ?? prof)}
              >
                {r.label}
              </Button>
            ))
          )}
        </div>
      )}
      <div className="cp-card as-card">
        <div className="as-input">
          {w && pick == null && (
            <div className="as-mirror" aria-hidden>
              {marked(text, w.spans)}
            </div>
          )}
          <TextField
            bare
            multiline
            ref={area}
            rows={1}
            value={text}
            placeholder="Add a task or ask anything"
            aria-label="Add a task or ask anything"
            onFocus={(e) => {
              setFocused(true);
              reveal(e);
            }}
            onBlur={() => setFocused(false)}
            onChange={(e) => {
              setText(e.target.value);
              if (!e.target.value.trim()) {
                setAsking(false);
                setNoWhen(false);
                setPick(null);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submit();
              }
            }}
          />
        </div>
        <div className="cp-foot">
          <span className="cp-spacer" />
          <Voice onText={dictate} autoStart={voice} />
          <Tooltip text={m === 'ask' ? 'Ask Claude in a new chat' : 'Save'}>
            <Pressable
              className="cp-send"
              onPointerDown={(e) => e.preventDefault()}
              aria-label="Send"
              disabled={!typed}
              onClick={() => void submit()}
            >
              <Icon name="arrow-up" />
            </Pressable>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}
