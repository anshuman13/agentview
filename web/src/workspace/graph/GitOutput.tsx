import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { GitRun } from '../../../../shared/protocol';
import { errText } from '../../../../shared/util';
import { createStore } from '../../ui/hooks/createStore';
import { Button, Confirm, CopyButton, Dialog, EmptyState, Pressable, Spinner, Switch, toast } from '../../ui';
import { Icon } from '../../ui/Icon';
import { copyText, cx } from '../../ui/util';
import { runScmCommand, useScmCommand } from '../changes/scmCommands';
import { fetchOutput, stopOutput } from './gitApi';
import { age } from './GraphRow';

// The dialog is shown while above 0; each open or Retry counts up, so it loads again.
const open = createStore(0);
export const showGitOutput = () => open.set(open.get() + 1);

// A failed git action's toast; Show Output opens Source Control with the run log.
export const gitFailed = (err: unknown) =>
  toast(errText(err), { tone: 'err', action: { label: 'Show Output', run: () => runScmCommand('git:output') } });

// Stops the newest running git write whose command is one of verbs, for banners that do not know its run id.
export const stopGitRun = (verbs: string[]) =>
  fetchOutput()
    .then(({ runs }) => {
      const run = runs.find((r) => r.running && r.write && verbs.includes(r.args[0]));
      if (!run) throw new Error('No git command is running');
      return stopOutput(run.id);
    })
    .catch((err) => toast(errText(err), { tone: 'err' }));

// A write stopped by the user is not an error: a neutral toast ("Push stopped") and true, so callers show no error.
export const stoppedToast = (text: string) => {
  const m = /^git (\S+) was stopped$/.exec(text);
  if (m) toast(`${m[1][0].toUpperCase()}${m[1].slice(1)} stopped`);
  return !!m;
};

// The lock path in git's "Unable to create '.../index.lock': File exists", else ''.
export const lockPath = (text: string) => /Unable to create '([^']*index\.lock)': File exists/.exec(text)?.[1] ?? '';

// Remove Lock File... for a stale index.lock, behind a Confirm; while a Source Control write runs (its own lock) it is
// left out, so other is shown instead.
export function RemoveLock({
  error,
  run,
  link,
  other = null,
}: {
  error: string;
  run: (action: string) => Promise<unknown>;
  link?: boolean;
  other?: ReactNode;
}) {
  const file = lockPath(error);
  const [writing, setWriting] = useState(true);
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    if (!file) return;
    void fetchOutput()
      .then(({ runs }) => setWriting(runs.some((r) => r.running && r.write)))
      .catch(() => setWriting(false));
  }, [file]);
  if (!file || writing) return <>{other}</>;
  const open = () => setAsk(true);
  return (
    <>
      {link ? (
        <Pressable link onClick={open}>
          Remove Lock File...
        </Pressable>
      ) : (
        <Button small icon="unlock" onClick={open}>
          Remove Lock File...
        </Button>
      )}
      {ask && (
        <Confirm
          title="Remove the git lock file?"
          detail={`${file} is left by a git command that crashed or was killed. Close other git tools (editors, terminals) first, or their git command can break.`}
          action="Remove Lock File"
          run={() => run('remove-lock')}
          onClose={() => setAsk(false)}
        />
      )}
    </>
  );
}

// Stop on a running git write; the run itself reports how it ended.
export function StopGit({ verbs, id }: { verbs?: string[]; id?: number }) {
  const [stopping, setStopping] = useState(false);
  const stop = () => {
    setStopping(true);
    const done =
      id === undefined ? stopGitRun(verbs ?? []) : stopOutput(id).catch((err) => toast(errText(err), { tone: 'err' }));
    void done.finally(() => setStopping(false));
  };
  return (
    <Button small icon="debug-stop" disabled={stopping} onClick={stop}>
      Stop
    </Button>
  );
}

const took = (ms?: number) => (ms === undefined ? '' : ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`);

// The command, how it ended and its kept output, for pasting into a bug report.
const runText = (run: GitRun) =>
  [
    `git ${run.args.join(' ')}`,
    run.running ? 'running' : `exit ${run.code ?? 'stopped'}`,
    [run.stderr, run.stdout].filter(Boolean).join('\n').trim(),
  ]
    .filter(Boolean)
    .join('\n');

// A running row starts open and keeps its tail in view until the user scrolls up; it stays open once the run ends.
function RunRow({ run }: { run: GitRun }) {
  const [shown, setShown] = useState(!!run.running);
  const pre = useRef<HTMLPreElement>(null);
  const atEnd = useRef(true);
  const failed = !run.running && run.code !== 0;
  const out = [run.stderr, run.stdout].filter(Boolean).join('\n').trim();
  useLayoutEffect(() => {
    const el = pre.current;
    if (el && run.running && atEnd.current) el.scrollTop = el.scrollHeight;
  });
  return (
    <li className={cx('scm-output-run', failed && 'failed')}>
      <div className="scm-output-line">
        <Pressable className="scm-output-row" aria-expanded={shown} onClick={() => setShown(!shown)}>
          <Icon name={shown ? 'chevron-down' : 'chevron-right'} />
          <span className="scm-output-args">git {run.args.join(' ')}</span>
          {run.running ? (
            <Spinner size="sm" label="Running" />
          ) : (
            <span className="scm-output-code">{failed ? `exit ${run.code ?? 'stopped'}` : took(run.ms)}</span>
          )}
          <span className="scm-output-age">{age(run.at)}</span>
        </Pressable>
        {shown && <CopyButton text={() => runText(run)} />}
        {run.running && run.write && <StopGit id={run.id} />}
      </div>
      {shown && (
        <pre
          ref={pre}
          className="scm-output-text"
          onScroll={(e) => {
            const el = e.currentTarget;
            atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
          }}
        >
          {out || (run.running ? 'Running...' : 'No output')}
        </pre>
      )}
    </li>
  );
}

// Writes only until "Show read commands" is on.
const listedRuns = (runs: GitRun[], reads: boolean) => runs.filter((r) => reads || r.write);

function RunList({ runs, reads, setReads }: { runs: GitRun[]; reads: boolean; setReads: (on: boolean) => void }) {
  const listed = listedRuns(runs, reads);
  return (
    <>
      <Switch size="sm" label="Show read commands" checked={reads} onChange={(e) => setReads(e.target.checked)} />
      {listed.length ? (
        <ul className="scm-output-list">
          {listed.map((r) => (
            <RunRow key={r.id} run={r} />
          ))}
        </ul>
      ) : (
        <EmptyState
          icon="output"
          title={reads ? 'No git commands yet' : 'No git writes yet'}
          hint={reads ? undefined : 'Status, log and diff reads show with Show read commands.'}
        />
      )}
    </>
  );
}

// Show Git Output: the server's last git writes in this repo, reads behind a switch, newest first, polled while one runs.
export function GitOutput() {
  const shown = open.use();
  const [runs, setRuns] = useState<GitRun[] | null>(null);
  const [error, setError] = useState('');
  const [reads, setReads] = useState(false);
  useScmCommand('git:output', showGitOutput);
  const running = runs?.some((r) => r.running) ?? false;
  useEffect(() => {
    if (!shown) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = () =>
      fetchOutput().then(
        (r) => {
          if (stop) return;
          setRuns(r.runs);
          if (r.runs.some((x) => x.running)) timer = setTimeout(load, 1000);
        },
        (err) => !stop && setError(errText(err)),
      );
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [shown]);
  if (!shown) return null;
  return (
    <Dialog
      title="Git Output"
      detail={running ? 'A git command is running.' : 'The last 200 git writes and 200 reads in this repo.'}
      icon="output"
      size="lg"
      className="scm-output"
      actions={(close) => (
        <>
          {!!runs && listedRuns(runs, reads).length > 0 && (
            <Button
              onClick={() =>
                copyText(listedRuns(runs, reads).map(runText).join('\n\n')).then(
                  () => toast('Copied'),
                  () => toast('Copy failed', { tone: 'err' }),
                )
              }
            >
              Copy All
            </Button>
          )}
          <Button onClick={close}>Close</Button>
        </>
      )}
      onClose={() => {
        open.set(0);
        setRuns(null);
        setReads(false);
        setError('');
      }}
    >
      {error ? (
        <EmptyState
          icon="error"
          title="Could not load the git output"
          hint={error}
          action={
            <Button
              onClick={() => {
                setError('');
                showGitOutput();
              }}
            >
              Retry
            </Button>
          }
        />
      ) : !runs ? (
        <Spinner label="Loading" />
      ) : (
        <RunList runs={runs} reads={reads} setReads={setReads} />
      )}
    </Dialog>
  );
}
