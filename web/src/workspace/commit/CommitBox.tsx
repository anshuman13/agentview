import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { errText } from '../../../../shared/util';
import { useStore } from '../../app/store';
import { postGit } from '../fileApi';
import {
  Banner,
  Button,
  type ConfirmRequest,
  IconButton,
  MenuItem,
  MenuSeparator,
  SplitButton,
  Switch,
  TextField,
} from '../../ui';
import { REVIEW_LOCAL } from '../../ops/Findings';
import { readText, saveText } from '../../ui/util';
import { askChat } from '../../chat/chatActions';
import { useScmCommand } from '../changes/scmCommands';
import type { Publish } from '../graph/ScmHeader';
import { fetchDetails } from '../graph/gitApi';
import { showGitOutput, StopGit } from '../graph/GitOutput';
import { recallStep } from './commitLogic';
import { providerLabel } from '../../../../shared/workspace/providers';

const DRAFT_PROMPT =
  'Propose a commit subject for the staged changes in this repo. Read them with `git diff --cached`. Reply with one imperative subject line under 50 characters, no trailing period, no body and nothing else.';

const subjectLength = (message: string) => message.split('\n')[0].length;

// A second row keeps the count clear of the sparkle button.
const messageRows = (message: string) =>
  Math.min(6, Math.max(subjectLength(message) > 50 ? 2 : 1, message.split('\n').length));

// The commit-msg hook refuses a subject over 50 characters.
function SubjectCount({ message }: { message: string }) {
  const n = subjectLength(message);
  return n > 50 ? <span className="scm-count">{n}/50</span> : null;
}

// ArrowUp in an empty or recalled box steps back through `subjects`, ArrowDown forward; typing ends recall.
function useRecall(subjects: string[], setMessage: (text: string) => void) {
  const at = useRef(-1);
  return (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const older = e.key === 'ArrowUp';
    if ((!older && e.key !== 'ArrowDown') || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const message = e.currentTarget.value;
    const index = message === '' ? -1 : subjects[at.current] === message ? at.current : null;
    const step = index === null ? null : recallStep(subjects, index, older);
    if (!step) return;
    e.preventDefault();
    at.current = step.index;
    setMessage(step.text);
  };
}

const DRAFT_KEY = 'agentview:scm-draft:';
// The typed message outlives the view: Source Control unmounts when another sidebar view opens.
function useDraft(cwd: string) {
  const key = DRAFT_KEY + cwd;
  const read = () => readText(key, true) ?? '';
  const [draft, setDraft] = useState(() => ({ key, text: read() }));
  const message = draft.key === key ? draft.text : read();
  const setMessage = useCallback(
    (next: string | ((m: string) => string)) =>
      setDraft((d) => {
        const text = typeof next === 'function' ? next(d.key === key ? d.text : (readText(key, true) ?? '')) : next;
        saveText(key, text || null, true);
        return { key, text };
      }),
    [key],
  );
  return [message, setMessage] as const;
}

// Amend prefills HEAD's message and may commit with nothing staged, to reword it.
export function CommitBox({
  cwd,
  branch,
  changed,
  staged,
  unstaged,
  conflicts,
  head,
  prepared,
  pushed,
  recall,
  onStageAll,
  onCommit,
  onPublish,
  onAsk,
  onError,
}: {
  cwd: string;
  branch: string;
  changed: number;
  staged: number;
  unstaged: number;
  conflicts: number;
  head?: string;
  prepared?: string;
  pushed: boolean;
  recall: string[];
  onStageAll: () => Promise<boolean>;
  onCommit: (body: { message: string; amend?: boolean }) => Promise<boolean>;
  onPublish?: Publish;
  onAsk: (ask: ConfirmRequest) => void;
  onError: (text: string) => void;
}) {
  const [message, setMessage] = useDraft(cwd);
  const recallKey = useRecall(recall, setMessage);
  useEffect(() => {
    if (prepared) setMessage((m) => m || prepared);
  }, [prepared, setMessage]);
  const [amend, setAmend] = useState(false);
  const [committing, setCommitting] = useState(false);
  const label = useStore((s) => providerLabel(s.session.provider));
  // With nothing staged, Commit offers to stage every change first, as VS Code's smart commit does.
  const stageAll = !amend && staged === 0 && unstaged > 0 && conflicts === 0;
  const canCommit = (amend || staged > 0 || stageAll) && message.trim() !== '';
  // Amending a pushed HEAD and pushing it would need a force push.
  const canPublish = canCommit && !committing && !!onPublish && !(amend && pushed);
  const commitNow = async (sync?: boolean) => {
    setCommitting(true);
    const ok = await onCommit(amend ? { message, amend } : { message }).finally(() => setCommitting(false));
    if (!ok) return;
    setMessage('');
    setAmend(false);
    if (sync !== undefined) await onPublish?.(sync);
  };
  const commit = async (sync?: boolean) => {
    if (!canCommit || committing) return;
    if (!stageAll) return commitNow(sync);
    onAsk({
      title: 'Stage all changes?',
      detail: `Stage all ${unstaged} ${unstaged === 1 ? 'change' : 'changes'} and commit?`,
      action: 'Stage All & Commit',
      neutral: true,
      run: async () => {
        if (await onStageAll()) await commitNow(sync);
      },
    });
  };
  const box = useRef<HTMLTextAreaElement>(null);
  useScmCommand('git:commit', () => (canCommit ? void commit() : box.current?.focus()));
  const publishCommand = (sync: boolean) => () => (canPublish ? void commit(sync) : box.current?.focus());
  useScmCommand('git:commitPush', publishCommand(false));
  useScmCommand('git:commitSync', publishCommand(true));
  const [writing, setWriting] = useState(false);
  // Typed text is only replaced after the Confirm; the answer is checked against the box as it is when it comes back.
  const generate = async () => {
    if (writing) return;
    setWriting(true);
    onError('');
    try {
      const { message: text } = (await postGit('commit-message', amend ? { amend } : {})) as { message: string };
      if (!box.current?.value.trim()) return setMessage(text);
      onAsk({
        title: 'Replace message?',
        detail: `Replace the typed message with "${text}"?`,
        action: 'Replace',
        neutral: true,
        run: async () => setMessage(text),
      });
    } catch (err) {
      onError(errText(err));
    } finally {
      setWriting(false);
    }
  };
  useScmCommand('git:generateMessage', () => void generate());
  const toggleAmend = (on: boolean) => {
    setAmend(on);
    if (!on) return setMessage('');
    if (head)
      void fetchDetails(head).then(
        (d) => setMessage(d.message),
        () => undefined,
      );
  };
  if (changed === 0 && !head) return null;
  return (
    <div className="scm-commit">
      <div className="scm-message">
        <TextField
          bare
          multiline
          className="ui-text"
          ref={box}
          value={message}
          rows={messageRows(message)}
          aria-label="Commit message"
          placeholder={`Message (⌘Enter to ${amend ? 'amend' : 'commit'}${branch ? ` on ${branch}` : ''})`}
          spellCheck={false}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            recallKey(e);
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void commit();
            }
          }}
        />
        <IconButton
          icon={writing ? 'loading' : 'sparkle'}
          spin={writing}
          className="scm-generate"
          label="Generate Commit Message"
          disabled={writing || changed === 0}
          onClick={() => void generate()}
        />
        <SubjectCount message={message} />
      </div>
      <Switch
        size="sm"
        label="Amend"
        checked={amend}
        disabled={!head}
        onChange={(e) => toggleAmend(e.target.checked)}
      />
      <SplitButton
        label={amend ? 'Amend' : 'Commit'}
        icon="check"
        disabled={!canCommit}
        loading={committing}
        title={
          amend
            ? 'Replace the last commit with this message and the staged changes'
            : staged
              ? 'Commit the staged changes'
              : 'Stage all changes and commit them'
        }
        onClick={() => void commit()}
        menu={(close) => (
          <>
            <MenuItem
              icon="repo-push"
              disabled={!canPublish}
              onClick={() => {
                close();
                void commit(false);
              }}
            >
              {amend ? 'Amend' : 'Commit'} & Push
            </MenuItem>
            <MenuItem
              icon="sync"
              disabled={!canPublish}
              onClick={() => {
                close();
                void commit(true);
              }}
            >
              {amend ? 'Amend' : 'Commit'} & Sync
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon="sparkle"
              disabled={staged === 0}
              onClick={() => {
                close();
                askChat(DRAFT_PROMPT);
              }}
            >
              Write message with {label}
            </MenuItem>
            <MenuItem
              icon="search"
              onClick={() => {
                close();
                askChat(REVIEW_LOCAL);
              }}
            >
              Review changes with {label}
            </MenuItem>
          </>
        )}
      />
      <Committing on={committing} />
    </div>
  );
}

function Committing({ on }: { on: boolean }) {
  if (!on) return null;
  return (
    <Banner
      className="scm-banner"
      action={
        <>
          <StopGit verbs={['commit']} />
          <Button small icon="output" onClick={showGitOutput}>
            Show Output
          </Button>
        </>
      }
    >
      Committing...
    </Banner>
  );
}
