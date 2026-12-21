import { assertNever } from '../../../../shared/util';
import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { send, setAtLatest, useStore } from '../../app/store';
import { Icon } from '../../ui/Icon';
import { CopyButton, Button, IconButton, EmptyState, LoadingBar, Pressable, Tooltip } from '../../ui';
import { Markdown } from '../Chat';
import { BlockedAsk } from '../cards/Pending';
import { ChangeReview } from '../cards/ReviewCard';
import { AlarmCard } from './rows/AlarmCard';
import { BuildCard } from './build/BuildCard';
import { BuildBar } from './build/BuildBar';
import { SketchCard } from './diagram/SketchCard';
import { DocCard, OpenFileCard } from './rows/DocCard';
import { SubChatRows } from './rows/SubChatRows';
import { FindBar, findPending, markHit, takeFind, type FindRequest } from './FindBar';
import { showTurn, turnPending } from '../../sessions/openChat';
import { RewindLink } from './rows/Rewind';
import { createFoldBuilder, type FoldRow } from './rows/workFold';
import {
  ALARM_TOOL,
  BUILD_TOOL,
  OPEN_TOOL,
  createTranscriptBuilder,
  exploreRuns,
  dayDividers,
  newMarker,
  newReplies,
  openAtNew,
  replyBefore,
  rewindReplies,
  turnAnswers,
  docCards,
  isDocFile,
  fileMeta,
  sameItem,
  type Item,
  type Rewind,
} from './rows/steps';
import { pressable, useTick } from '../../ui/util';
import { turnMeter } from '../../sessions/agents';
import { useCan } from '../useCan';
import { forkReply, resume, retry } from '../chatActions';
import { failedLine } from '../composer/composerLogic';
import { providerLabel } from '../../../../shared/workspace/providers';
import { isSketchPath } from '../../../../shared/text/sketches';
import { hiddenCount } from './window';
import type { ChatEvent } from '../../../../shared/protocol';
import { useStickyScroll } from './useStickyScroll';
import { useRowWindow, useSeenMark } from './useRowWindow';
import { UnsentRows, UserRow } from './rows/UserRow';
import { Tasks } from './build/TaskLines';
import { AgentRow, Explored, FileCard, Step } from './rows/StepRows';
import { freshReplies, knownIds } from './streamFade';
import './transcriptWidth';

export const Transcript = memo(function Transcript() {
  const events = useStore((s) => s.events);
  const cwd = useStore((s) => s.session.cwd);
  const running = useStore((s) => s.session.running);
  const chat = useStore((s) => s.session.id);
  const earlier = useStore((s) => s.earlier ?? 0);
  const provider = useStore((s) => s.session.provider);
  const failed = useStore((s) => !!s.live.find((c) => c.id === s.session.id)?.failed);
  const stalled = useStore((s) => !!s.live.find((c) => c.id === s.session.id)?.stalled);
  const sessionId = useStore((s) => s.session.sessionId);
  return (
    <TranscriptView
      key={chat}
      loaded={!!chat}
      sessionId={sessionId}
      events={events}
      earlier={earlier}
      cwd={cwd}
      running={running}
      failed={failed}
      stalled={stalled}
      label={providerLabel(provider)}
    />
  );
});

// The verbs the working line takes, one per turn, like Claude's "Stewing...".
const VERBS = ['Stewing', 'Pondering', 'Brewing', 'Mulling', 'Tinkering', 'Simmering', 'Churning', 'Noodling'];

// "··· Stewing... 15s" under a running turn: pulsing dots, a verb, how long it has run and the output tokens so far.
function Working() {
  const turn = useStore((s) => s.session.turn);
  const now = useTick(1000, Boolean(turn));
  const meta = turnMeter(turn, now);
  const verb = VERBS[Math.floor((turn?.startedAt ?? 0) / 1000) % VERBS.length];
  return (
    <div className="tr-working" role="status" aria-label="Working">
      <span className="tr-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="tr-doing">{verb}...</span>
      {meta && <span className="tr-meter">{meta}</span>}
    </div>
  );
}

function EndLine({ text, label, onPress }: { text: string; label: string; onPress: () => void }) {
  const [sent, setSent] = useState(false);
  return (
    <div className="tr-failed">
      <span className="tr-failed-text">{text}</span>
      {!sent && (
        <Button
          small
          onClick={() => {
            setSent(true);
            onPress();
          }}
        >
          {label}
        </Button>
      )}
    </div>
  );
}

// The finished top-level reply a node lies in.
function TranscriptView({
  loaded,
  sessionId,
  events,
  earlier,
  cwd,
  running,
  failed,
  stalled,
  label,
}: {
  loaded: boolean;
  sessionId: string | null;
  events: ChatEvent[];
  earlier: number;
  cwd: string;
  running: boolean;
  failed: boolean;
  stalled: boolean;
  label: string;
}) {
  const [build] = useState(createTranscriptBuilder);
  const items = useMemo(() => build(events), [build, events]);
  const last = events[events.length - 1];
  const scroll = useStickyScroll(items, last, running);
  const { box, rows, stuck, behind, onScroll, jump } = scroll;
  const canRewind = useCan('rewind');
  const canFork = useCan('forkAt');
  const rewinds = useMemo(
    () => new Map([...rewindReplies(items)].map(([reply, r]) => [reply, { ...r, before: replyBefore(items, r.id) }])),
    [items],
  );
  const answers = useMemo(() => turnAnswers(items, running), [items, running]);
  const ats = useMemo(() => new Map(events.map((e) => [e.id, e.at])), [events]);
  const replyCount = useMemo(() => items.filter((it) => it.kind === 'assistant').length, [items]);
  const cards = useMemo(() => docCards(items), [items]);
  const [fold] = useState(createFoldBuilder);
  const list = useMemo<FoldRow[]>(
    () =>
      fold(items, events, cards).filter(
        (r) => r.kind === 'item' || r.steps.length > 0 || r.work.tools > 0 || r.thought !== '',
      ),
    [fold, items, events, cards],
  );
  const { shown, start, from, staging, loading, showEarlier, reveal } = useRowWindow(
    list.length,
    replyCount,
    earlier,
    box,
    scroll.stick,
  );
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    setAtLatest(stuck && !finding);
    return () => setAtLatest(false);
  }, [stuck, finding]);
  // n remounts the bar when a message hit arrives while it is open.
  const [begun, setBegun] = useState<{ n: number; request: FindRequest | null }>({ n: 0, request: null });
  const chatId = useRef(sessionId);
  chatId.current = sessionId;
  // A hit in an earlier sub-chat opens that sub-chat's row at the hit instead of the find bar.
  const [subFind, setSubFind] = useState<FindRequest | null>(null);
  const begin = () => {
    const request = takeFind(chatId.current);
    if (request?.sub && request.sub !== chatId.current) {
      setSubFind(request);
      return 'sub';
    }
    if (request) setBegun((b) => ({ n: b.n + 1, request }));
    return request;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: listens once per mount; begin reads the chat id from a ref
  useEffect(() => {
    const first = begin();
    if (first && first !== 'sub') setFinding(true);
    const open = () => {
      if (begin() === 'sub') return;
      setFinding(true);
      document.querySelector<HTMLInputElement>('.tr-find input')?.focus();
    };
    window.addEventListener('agentview:find', open);
    return () => window.removeEventListener('agentview:find', open);
  }, []);
  const rowAt = (id: string) =>
    list.findIndex((r) => (r.kind === 'item' ? r.it.id === id : r.hidden.some((h) => h.id === id)));
  const goToHit = (id: string) => {
    let at = rowAt(id);
    if (at < 0) {
      const prompt = events
        .slice(0, events.findIndex((e) => e.id === id) + 1)
        .reverse()
        .find((e) => e.kind === 'user');
      at = prompt ? rowAt(prompt.id) : -1;
    }
    if (at < 0)
      return () => {
        // Nothing was scheduled, so nothing to undo.
      };
    const r = list[at];
    scroll.stick.current = false;
    reveal(list.length - at);
    return showTurn(r.kind === 'item' ? r.it.id : `work:${r.id}`, markHit);
  };
  const runs = useMemo(() => exploreRuns(items), [items]);
  const mark = useSeenMark();
  const days = useMemo(() => dayDividers(items, Date.now()), [items]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: recomputes on new events, not on each streamed delta
  const newId = useMemo(
    () => (mark.seen > 0 ? newMarker(items, ats, mark.seen, mark.openedAt) : null),
    [mark, events.length],
  );
  const newRow = useMemo(
    () => list.find((r) => (r.kind === 'item' ? r.it.id === newId : r.hidden.some((h) => h.id === newId))),
    [list, newId],
  );
  const openId = useMemo(() => openAtNew(items, newId), [items, newId]);
  const opened = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs until the transcript opens once, then the opened ref stops it
  useLayoutEffect(() => {
    if (opened.current || !list.length) return;
    if (!openId || !newRow || finding || findPending(sessionId) || turnPending() || !scroll.stick.current) {
      opened.current = true;
      return;
    }
    const at = list.indexOf(newRow);
    if (at < from) {
      reveal(list.length - at);
      return;
    }
    opened.current = true;
    scroll.openAtLine();
  }, [openId, newRow, from, finding, list.length]);
  const folded = useMemo(() => new Set([...runs].flatMap(([, r]) => r.slice(1).map((s) => s.id))), [runs]);
  const replies = stuck ? 0 : newReplies(items, scroll.leftAt);
  const jumpLabel = `Jump to latest${replies > 0 ? ` · ${replies} new ${replies === 1 ? 'reply' : 'replies'}` : ''}`;
  const failText = failed && !running ? failedLine(events, label) : null;
  const known = useRef<Set<string> | null>(null);
  const fresh = freshReplies(known.current, items);
  useEffect(() => {
    known.current = knownIds(known.current, items);
  }, [items]);

  const rowOf = (it: Item, first: boolean) => {
    if (!first && folded.has(it.id)) return null;
    const run = runs.get(it.id);
    if (run) return <Explored key={it.id} id={it.id} run={run} cwd={cwd} />;
    return (
      <Row
        key={it.id}
        it={it}
        cwd={cwd}
        settled={!running}
        card={cards.has(it.id)}
        answer={answers.has(it.id)}
        at={answers.has(it.id) ? ats.get(it.id) : undefined}
        fork={canFork && !running && answers.has(it.id)}
        rewind={canRewind && !running ? rewinds.get(it.id) : undefined}
        fresh={fresh.has(it.id)}
      />
    );
  };

  return (
    <div className="tr-host">
      {items.length === 0 && !loaded && <LoadingBar label="Loading the chat" />}
      <BuildBar sessionId={sessionId} events={events} />
      {finding && (
        <FindBar
          key={begun.n}
          events={events}
          earlier={earlier}
          start={begun.request}
          go={goToHit}
          onClose={() => setFinding(false)}
        />
      )}
      <div ref={box} className="tr" onScroll={onScroll}>
        <div ref={rows} className="tr-rows">
          <SubChatRows
            sessionId={sessionId}
            cwd={cwd}
            find={subFind}
            unstick={() => {
              scroll.stick.current = false;
            }}
          />
          {items.length === 0 && loaded && <EmptyState look="line" title="No messages yet" />}
          {!staging && (start > 0 || earlier > 0) && (
            <div className="tr-more" {...pressable(() => showEarlier())}>
              {loading && <LoadingBar label="Loading earlier" />}
              {`Show earlier (${hiddenCount(earlier, list.length, shown)} hidden)`}
            </div>
          )}
          {list.slice(from).map((r, i) => {
            const id = r.kind === 'item' ? r.it.id : `work:${r.id}`;
            const day = r.kind === 'item' ? days.get(r.it.id) : undefined;
            const row = r.kind === 'fold' ? <Tasks key={id} row={r} live={running && r.last} /> : rowOf(r.it, i === 0);
            return day || r === newRow ? (
              <Fragment key={id}>
                {day && (
                  <div className="tr-day">
                    <span>{day}</span>
                  </div>
                )}
                {r === newRow && (
                  <div className="tr-new">
                    <span>New</span>
                  </div>
                )}
                {row}
              </Fragment>
            ) : (
              row
            );
          })}
          {running && <Working />}
          {failText && <EndLine key={events.length} text={failText} label="Retry" onPress={retry} />}
          {stalled && !failed && <EndLine text="No activity for 10 min" label="Resume" onPress={resume} />}
          <UnsentRows />
        </div>
      </div>
      {!stuck && (behind || running) && (
        <Tooltip text={jumpLabel} describe={false}>
          <Pressable className="tr-jump" aria-label={jumpLabel} onClick={jump}>
            <Icon name="arrow-down" small />
            {replies > 0 && <span className="badge quiet">{replies > 9 ? '9+' : replies}</span>}
          </Pressable>
        </Tooltip>
      )}
    </div>
  );
}

export const Row = memo(
  RowImpl,
  (p, n) =>
    p.cwd === n.cwd &&
    p.settled === n.settled &&
    p.card === n.card &&
    p.answer === n.answer &&
    p.fork === n.fork &&
    p.rewind?.id === n.rewind?.id &&
    p.readOnly === n.readOnly &&
    sameItem(p.it, n.it),
);

function RowImpl({
  it,
  cwd,
  settled,
  card,
  answer,
  at,
  fork,
  rewind,
  readOnly,
  fresh,
}: {
  it: Item;
  cwd: string;
  settled?: boolean;
  card?: boolean;
  answer?: boolean;
  // When the answer was sent, shown at the right of its actions.
  at?: number;
  fork?: boolean;
  rewind?: Rewind;
  readOnly?: boolean;
  fresh?: boolean;
}) {
  const label = useStore((s) => providerLabel(s.session.provider));
  switch (it.kind) {
    case 'user':
      return <UserRow it={it} label={label} readOnly={readOnly} />;
    case 'assistant':
      return (
        <div id={`turn-${it.id}`} className={`tr-assistant ${it.streaming ? 'streaming' : ''}`}>
          <Markdown text={it.text} id={it.streaming ? undefined : it.id} fade={it.streaming} fresh={fresh} />
          {!it.streaming && (answer || rewind) && (
            <div className="tr-acts">
              {answer && <CopyButton text={it.text.trim()} label="Copy reply" />}
              {fork && <IconButton icon="repo-forked" label="Fork from here" onClick={() => forkReply(it.id)} />}
              {rewind && <RewindLink rewind={rewind} />}
              {answer && at != null && (
                <span className="tr-time">
                  {new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                </span>
              )}
            </div>
          )}
        </div>
      );
    case 'system': {
      const from = it.from;
      if (from)
        return (
          <Pressable className="tr-system link" onClick={() => send({ type: 'open_session', sessionId: from })}>
            {it.text}
          </Pressable>
        );
      return <div className={`tr-system${it.error ? ' err' : ''}`}>{it.text}</div>;
    }
    case 'step':
      if (it.use.name === ALARM_TOOL) return <AlarmCard use={it.use} result={it.result} running={!settled} />;
      if (it.use.name === BUILD_TOOL) return <BuildCard use={it.use} result={it.result} />;
      if (it.use.name === OPEN_TOOL) return <OpenFileCard use={it.use} cwd={cwd} />;
      return <Step use={it.use} result={it.result} cwd={cwd} settled={settled} />;
    case 'file':
      if (isSketchPath(it.path) && !it.error) return <SketchCard path={it.path} meta={fileMeta(it, 'Sketch')} />;
      if (card && isDocFile(it.path) && !it.error) return <DocCard it={it} cwd={cwd} />;
      return <FileCard it={it} cwd={cwd} />;
    case 'agent':
      return <AgentRow it={it} cwd={cwd} />;
    case 'blocked':
      return <BlockedAsk ev={it.ev} />;
    case 'review':
      return <ChangeReview ev={it.ev} />;
    default:
      return assertNever(it);
  }
}
