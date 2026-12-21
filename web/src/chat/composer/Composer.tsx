import { memo, useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useStore } from '../../app/store';
import { recognizer, useDictation } from './Voice';
import { PopItems } from './ComposerPop';
import { Announcer } from '../Announcer';
import { ChatSettings, useChatSettings, type Pick } from '../ChatSettings';
import { ghostFor, joinMarks, splitMarks } from './composerLogic';
import { AttachmentsBar } from './AttachmentsBar';
import { ComposerFoot } from './ComposerFoot';
import { ComposerStats } from './ComposerStats';
import { SharedConfirm, useSharedIntake } from './SharedText';
import { BackgroundShells } from './BackgroundShells';
import { useAutocomplete } from './useAutocomplete';
import { useAutoHeight } from './useAutoHeight';
import { useCan } from '../useCan';
import { useComposerEvents } from './useComposerEvents';
import { useComposerKeys } from './useComposerKeys';
import { useDraft, usePromptHistory } from './usePromptHistory';
import { useSubmit } from './useSubmit';
import { useUploads } from './useUploads';
import { providerLabel } from '../../../../shared/workspace/providers';
import { composerPlaceholder } from '../../../../shared/chat/composerText';
import { QUICK_REPLIES, quickReplies } from '../../../../shared/chat/quickReplies';
import type { ChatEvent } from '../../../../shared/protocol';
import { Button, Kbd, Listbox, TextField } from '../../ui';
import { withElements, type PickedElement } from '../../../../shared/chat/elementPick';
import { withComments, type LineComment } from '../../../../shared/text/lineComment';

function placeholderFor(label: string, running: boolean, waiting: boolean, compacting: boolean) {
  const state = waiting ? 'waiting' : compacting ? 'compacting' : running ? 'running' : 'idle';
  return composerPlaceholder(label, state, 'desktop', recognizer() !== undefined);
}

// Quick replies worked out once per events list, not on every store update.
let lastReplies: { events: ChatEvent[]; key: string } | null = null;
function repliesKey(events: ChatEvent[]) {
  if (lastReplies?.events !== events) lastReplies = { events, key: quickReplies(events).join('\n') };
  return lastReplies.key;
}

// A trailing newline needs a character after it to take up a line in the mirror.
const mirrorText = (t: string) => (t.endsWith('\n') ? `${t}\u200b` : t);

export const Composer = memo(function Composer() {
  const chat = useStore((s) => s.session.id);
  const sessionId = useStore((s) => s.session.sessionId);
  const running = useStore((s) => s.session.running);
  const label = useStore((s) => providerLabel(s.session.provider));
  const compacting = useStore((s) => s.session.compacting);
  const waiting = useStore((s) => s.pending.length > 0);
  const asked = useStore((s) => repliesKey(s.events));
  const { mode, modes } = useChatSettings();
  const [pick, setPick] = useState<Pick | null>(null);
  const [caret, setCaret] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const canEffort = useCan('effort');
  const ta = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const wantCaret = useRef<number | null>(null);
  const popId = useId();
  const [full, setFull] = useDraft(chat, sessionId, () => {
    h.setHist(null);
    setPick(null);
  });
  const { body: text, marks } = splitMarks(full);
  const setText: Dispatch<SetStateAction<string>> = (next) =>
    setFull((f) => {
      const s = splitMarks(f);
      return joinMarks(typeof next === 'function' ? next(s.body) : next, s.marks);
    });
  const setMarks = (change: (marks: string[]) => string[]) =>
    setFull((f) => {
      const s = splitMarks(f);
      return joinMarks(s.body, change(s.marks));
    });
  const h = usePromptHistory(chat);
  const ac = useAutocomplete(text, caret);
  const dictate = useDictation(text, setText);
  const { uploading, attach } = useUploads((m) => setMarks((l) => [...l, m]), ta);
  const [shared, setShared] = useSharedIntake(attach);
  const [elements, setElements] = useState<PickedElement[]>([]);
  useEffect(() => {
    const add = (e: Event) => setElements((l) => [...l, (e as CustomEvent<PickedElement>).detail]);
    window.addEventListener('agentview:element', add);
    return () => window.removeEventListener('agentview:element', add);
  }, []);
  const [comments, setComments] = useState<LineComment[]>([]);
  useEffect(() => {
    const add = (e: Event) => setComments((l) => [...l, (e as CustomEvent<LineComment>).detail]);
    window.addEventListener('agentview:comment', add);
    return () => window.removeEventListener('agentview:comment', add);
  }, []);
  useEffect(() => {
    const add = (e: Event) => void attach((e as CustomEvent<File[]>).detail);
    window.addEventListener('agentview:attach', add);
    return () => window.removeEventListener('agentview:attach', add);
  }, [attach]);

  const ghost = !ac.open && !ac.shell && ac.at === text.length ? ghostFor(text, h.history) : '';
  const typed = full.trim().length > 0 || elements.length > 0 || comments.length > 0;
  useAutoHeight(ta, mirror, wantCaret, setCaret, [text, ghost]);

  const apply = (next: string, c?: number) => {
    const s = splitMarks(next);
    wantCaret.current = c ?? s.body.length;
    setFull(joinMarks(s.body, s.marks.length ? s.marks : marks));
  };
  const applyFull = (next: string) => {
    wantCaret.current = splitMarks(next).body.length;
    setFull(next);
  };
  const { submit } = useSubmit({
    text:
      (elements.length || comments.length) && !ac.shell ? withComments(withElements(full, elements), comments) : full,
    setText: setFull,
    shell: ac.shell,
    uploading,
    clear: () => {
      wantCaret.current = 0;
      setFull('');
      setElements([]);
      setComments([]);
    },
    sentHistory: h.sentHistory,
    setSentHistory: h.setSentHistory,
    clearHistoryStep: () => h.setHist(null),
  });

  const [quick, setQuick] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a quick reply sends once, with the submit from the render that has its text
  useEffect(() => {
    if (quick) submit();
  }, [quick]);
  const reply = (t: string) => {
    applyFull(t);
    setQuick((n) => n + 1);
  };

  useComposerEvents({ ta, wantCaret, setText, setPick, root, canEffort });

  const { choose, onKeyDown } = useComposerKeys({ text, full, mode, modes, ghost, ac, h, apply, applyFull, submit });

  return (
    <div ref={root} className="cp" data-mode={mode}>
      {shared !== null && <SharedConfirm shared={shared} setShared={setShared} setText={setText} />}
      <BackgroundShells />
      {asked && !running && !waiting && !typed && (
        <div className="cp-quick" role="group" aria-label="Quick replies">
          {asked.split('\n').map((t) => (
            <Button key={t} small icon={QUICK_REPLIES.includes(t) ? undefined : 'reply'} onClick={() => reply(t)}>
              {t}
            </Button>
          ))}
        </div>
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: file drop target; pasting files in the field attaches from the keyboard */}
      <div
        ref={ac.card}
        className={`cp-card${ac.shell ? ' shell' : ''}`}
        onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
        onDrop={(e) => {
          if (e.dataTransfer.files.length) {
            e.preventDefault();
            void attach([...e.dataTransfer.files]);
          }
        }}
      >
        <AttachmentsBar
          marks={marks}
          remove={(i) => setMarks((l) => l.filter((_, j) => j !== i))}
          elements={elements}
          drop={(i) => setElements((l) => l.filter((_, j) => j !== i))}
          comments={comments}
          dropComment={(i) => setComments((l) => l.filter((_, j) => j !== i))}
        />
        <div className="cp-text">
          <div ref={mirror} className="cp-mirror" aria-hidden>
            <span className="cp-typed">{mirrorText(text)}</span>
            <span className="cp-ghost">{ghost}</span>
            {ghost && <Kbd className="cp-key">Tab</Kbd>}
          </div>
          <TextField
            bare
            multiline
            ref={ta}
            value={text}
            rows={1}
            aria-label={`Message ${label}`}
            aria-autocomplete="list"
            aria-controls={ac.open ? popId : undefined}
            aria-activedescendant={ac.open ? `${popId}-${ac.sel}` : undefined}
            placeholder={placeholderFor(label, running, waiting, compacting)}
            spellCheck={!ac.shell}
            onChange={(e) => {
              setText(e.target.value);
              setCaret(e.target.selectionStart);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onKeyDown={onKeyDown}
            onPaste={(e) => {
              if (e.clipboardData.files.length) {
                e.preventDefault();
                void attach([...e.clipboardData.files]);
              }
            }}
          />
        </div>
        <ComposerFoot
          uploading={uploading}
          typed={typed}
          shell={ac.shell}
          setPick={setPick}
          attach={attach}
          dictate={dictate}
          submit={submit}
        />
      </div>
      <ComposerStats hint={ac.shell ? 'Runs in the terminal' : ''} />
      {ac.open && (
        <Listbox
          ref={ac.pop}
          id={popId}
          className="cp-pop"
          aria-label={ac.trigger?.kind === 'command' ? 'Commands' : 'Files'}
        >
          <PopItems items={ac.items} kind={ac.trigger?.kind} popId={popId} sel={ac.sel} choose={choose} />
        </Listbox>
      )}
      <Announcer key={chat} />
      <ChatSettings pick={pick} setPick={setPick} />
    </div>
  );
});
