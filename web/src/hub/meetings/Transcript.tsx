import { useEffect, useMemo, useState } from 'react';
import { useAssistantStore } from '../data';
import { errorText } from '../data/tasks/engine';
import {
  SUMMARY_TEMPLATES,
  rememberTemplate,
  summaryInstructions,
  templateFor,
  type SummaryTemplate,
} from '../data/meetings/summaryTemplates';
import { talkTime } from '../data/meetings/talkTime';
import type { Meeting } from '../data/wiki/wiki';
import { Icon } from '../../ui/Icon';
import { cssVars, Button, EmptyState, Loading, SectionHeader, Select, toast, Tooltip } from '../../ui';
import { SearchedOutput } from '../../ui/code/SearchedOutput';
import { markSegments, matchLabel, plural } from '../../ui/util';
import { queryWords } from '../data/ask/match';
import { transcriptQueryFor } from '../view';
import { rowKey } from '../data/sync';
import { useSnackTask } from '../tasks/useSnackTask';

// The transcript text stays on the hub; a summarized meeting fetches it for the talk time and the Transcript section, again after each new summary.
export function useTranscript(m: Meeting, on: boolean) {
  const store = useAssistantStore();
  const [got, setGot] = useState<{ key: string; text: string | null; error?: string }>();
  const [tick, setTick] = useState(0);
  const key = rowKey(m);
  useEffect(() => {
    if (!on) return;
    let live = true;
    store.transcript(m).then(
      (text) => live && setGot({ key, text }),
      (err) => live && setGot({ key, text: null, error: errorText(err) }),
    );
    return () => {
      live = false;
    };
  }, [key, on, m.summary, store, tick]);
  const reload = () => {
    setGot(undefined);
    setTick((t) => t + 1);
  };
  return got?.key === key ? { ...got, reload } : undefined;
}

const TOP = 5;

export function TalkTime({ text, actions, decisions }: { text: string; actions: number; decisions: number }) {
  const speakers = useMemo(() => talkTime(text), [text]);
  if (!speakers.length) return null;
  const top = speakers.slice(0, TOP);
  const rest = speakers.slice(TOP).reduce((a, s) => a + s.share, 0);
  const parts = rest > 0 ? [...top, { name: 'Others', share: rest }] : top;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return (
    <section className="mt-sec">
      <h2>
        Talk time
        <span className="mt-of">
          {plural(actions, 'action')} · {plural(decisions, 'decision')}
        </span>
      </h2>
      <div className="mt-talk" role="img" aria-label={parts.map((p) => `${p.name} ${pct(p.share)}`).join(', ')}>
        {parts.map((p, i) => (
          <Tooltip key={p.name} text={`${p.name} ${pct(p.share)}`}>
            <span className={`mt-talk-${i}`} style={cssVars({ '--share': pct(p.share) })} />
          </Tooltip>
        ))}
      </div>
      <div className="mt-talk-keys">
        {parts.map((p, i) => (
          <span key={p.name}>
            <i className={`mt-talk-${i}`} />
            {p.name} {pct(p.share)}
          </span>
        ))}
      </div>
    </section>
  );
}

export function Transcript({
  at,
  got,
}: {
  at: string;
  got: { text: string | null; error?: string; reload: () => void } | undefined;
}) {
  const [jump] = useState(() => transcriptQueryFor(at));
  const [open, setOpen] = useState(!!jump);
  const [query, setQuery] = useState(jump);
  const count = useMemo(
    () => (got?.text && query.trim() ? markSegments(got.text, queryWords(query)).filter((s) => s.hit).length : -1),
    [got?.text, query],
  );
  return (
    <section className="mt-sec mt-fold">
      <SectionHeader
        label="Transcript"
        count={!open && count >= 0 ? matchLabel(count) : undefined}
        open={open}
        onToggle={() => setOpen((v) => !v)}
      />
      {open &&
        (!got ? (
          <Loading />
        ) : got.error ? (
          <EmptyState
            look="line"
            size="sm"
            title="Could not load the transcript"
            hint={got.error}
            action={
              <Button small onClick={got.reload}>
                Retry
              </Button>
            }
          />
        ) : got.text ? (
          <SearchedOutput
            text={got.text}
            query={query}
            setQuery={setQuery}
            label="Search transcript"
            className="mt-transcript"
            jump={!!jump}
          />
        ) : (
          <EmptyState look="line" size="sm" title="No transcript kept for this meeting" />
        ))}
    </section>
  );
}

// A calendar meeting that has started has a transcript to read.
export const readable = (m: Meeting) => m.id.startsWith('cal:') && !!m.starts_at && m.starts_at <= Date.now();

export function SummaryFormat({ m, series }: { m: Meeting; series: Meeting[] }) {
  const store = useAssistantStore();
  const [busy, run] = useSnackTask();
  if (!readable(m)) return null;
  const choose = (key: SummaryTemplate) =>
    run(async () => {
      await store.fetchTranscript(m, summaryInstructions(key));
      rememberTemplate(m, key);
      toast(`Summary rewritten as ${SUMMARY_TEMPLATES[key].label}`);
    }, 'Summary failed');
  const suggested = templateFor(m, series);
  return (
    <Tooltip text="Summary format" describe={false}>
      <Select
        bare
        className="mt-sync"
        value=""
        disabled={busy}
        aria-label="Summary format"
        onChange={(e) => void choose(e.target.value as SummaryTemplate)}
      >
        <option value="" disabled>
          {busy ? 'Rewriting' : 'Summary format'}
        </option>
        {(Object.keys(SUMMARY_TEMPLATES) as SummaryTemplate[]).map((k) => (
          <option key={k} value={k}>
            {SUMMARY_TEMPLATES[k].label}
            {k === suggested ? ' (suggested)' : ''}
          </option>
        ))}
      </Select>
    </Tooltip>
  );
}

export function useRead(m: Meeting) {
  const store = useAssistantStore();
  const [busy, run] = useSnackTask();
  const read = () =>
    run(async () => {
      toast((await store.fetchTranscript(m)) ? 'Read the transcript' : 'No transcript found yet');
    }, 'Transcript sync failed');
  return { busy, read };
}

export function TranscriptButton({ m, label }: { m: Meeting; label: string }) {
  const { busy, read } = useRead(m);
  if (!readable(m)) return null;
  return (
    <Button small className="mt-sync" disabled={busy} title="Read the transcript: summary and actions" onClick={read}>
      <Icon name={busy ? 'loading' : 'sync'} small spin={busy} /> {busy ? 'Reading' : label}
    </Button>
  );
}

// The room microphone speaks for whoever sits in the room; asked once per meeting, a yes reads the transcript again with
// that speaker as me.
export function RoomMic({ m }: { m: Meeting }) {
  const store = useAssistantStore();
  const [busy, setBusy] = useState(false);
  if (!m.room || m.room_me != null) return null;
  const yes = async () => {
    setBusy(true);
    await store.editRow('meetings', m, { room_me: 1 });
    await store.syncNow();
    try {
      const { error } = store.snapshot().sync;
      if (error) throw new Error(`the room mic answer did not sync: ${error}`);
      await store.fetchTranscript(m);
      toast('Read again with the room mic as you');
    } catch (err) {
      toast(`Transcript sync failed: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-room">
      <Icon name="mic" />
      <span>
        Were you on the room mic, <b>{m.room}</b>?
      </span>
      <Button small disabled={busy} onClick={() => void store.editRow('meetings', m, { room_me: 0 })}>
        No
      </Button>
      <Button variant="primary" small disabled={busy} onClick={yes}>
        {busy ? 'Reading' : 'Yes, me'}
      </Button>
    </div>
  );
}
