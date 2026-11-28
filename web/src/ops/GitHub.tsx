import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { nameHueVar } from '../../../shared/nameHue';
import { createPortal } from 'react-dom';
import { send, useStore } from '../app/store';
import { Icon } from '../ui/Icon';
import { EmptyState } from '../ui/Panel';
import { Findings } from './Findings';
import { Markdown } from '../chat/Chat';
import { Counts, Files, splitDiff } from '../ui/DiffFiles';
import { CheckIcon, StateChip, load, setViewOpen, useList } from './pulls';
import { actOnPull, fetchPull, fixPull } from './opsApi';
import { newChat } from '../app/newChat';
import { Confirm, type ConfirmRequest } from '../ui/Confirm';
import type { PullRequest, PullRequestDetail } from '../../../shared/protocol';
import { errText } from '../../../shared/util';
import { ago, pressable, showChat, useSlot } from '../ui/util';
import { askChat } from '../chat/chatActions';
import { Skeleton } from '../ui/Skeleton';
import { Row } from '../ui/Row';
import { Section } from '../ui/Section';
import { Button, IconButton } from '../ui/Button';
import '../styles/features/wiki.css';
import '../styles/features/meetings.css';
import { providerLabel } from '../../../shared/providers';
import '../styles/features/github.css';

const initials = (login: string) => (login.replace(/^app\//, '').match(/[A-Za-z0-9]+/g) ?? ['?']).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

const SETUP: Array<{ test: RegExp; icon: string; title: string; text: string; cmd?: string }> = [
  { test: /not installed/i, icon: 'terminal', title: 'GitHub CLI not installed', text: 'Install it, then refresh', cmd: 'brew install gh' },
  { test: /not logged in/i, icon: 'account', title: 'Not signed in to GitHub', text: 'Sign in with the GitHub CLI, then refresh', cmd: 'gh auth login' },
  { test: /no GitHub remote/i, icon: 'github', title: 'No GitHub remote', text: 'Open a chat in a folder whose repository lives on GitHub' },
];

const Avatar = ({ login }: { login: string }) => <span className="gh-avatar" title={login} style={{ '--h': nameHueVar(login) } as CSSProperties}>{initials(login)}</span>;
function PrRow({ pr, onOpen }: { pr: PullRequest; onOpen: () => void }) {
  const chat = useStore((s) => s.live.find((c) => c.pr === pr.number));
  return (
    <Row
      plain
      data-pr={pr.number}
      {...pressable(onOpen)}
      leading={<CheckIcon state={pr.checks} />}
      title={pr.title}
      meta={`#${pr.number} · ${pr.author} · ${pr.branch}${pr.autoMerge ? ' · Auto-merge' : ''} · ${ago(pr.updatedAt)}`}
      trailing={
        <>
          {chat && <IconButton icon="comment" label="Open chat" size="sm" title={`Open the chat that created this pull request: ${chat.title}`} onClick={(e) => { e.stopPropagation(); send({ type: 'view', id: chat.id }); }} />}
          {pr.draft ? <span className="chip outline pill sm">Draft</span> : <StateChip state={pr.review} />}
        </>
      }
    />
  );
}

function PrGroup({ title, empty, prs, onOpen }: { title: string; empty: string; prs: PullRequest[]; onOpen: (p: PullRequest) => void }) {
  const [open, setOpen] = useState(true);
  return (
    <section>
      <Section label={title} count={prs.length} open={open} onToggle={() => setOpen(!open)} />
      {open && <div className="as-group">{prs.length ? prs.map((p) => <PrRow key={p.number} pr={p} onOpen={() => onOpen(p)} />) : <EmptyState size="sm" title={empty} />}</div>}
    </section>
  );
}

function Problem({ error }: { error: string }) {
  const setup = SETUP.find((s) => s.test.test(error));
  if (!setup) return <div className="gh-error" role="alert"><Icon name="error" small /> {error}</div>;
  return (
    <EmptyState size="md" icon={setup.icon} title={setup.title} hint={<>{setup.text}{setup.cmd && <pre className="gh-cmd">{setup.cmd}</pre>}</>} />
  );
}

function PrList({ onOpen }: { onOpen: (n: number) => void }) {
  const cwd = useStore((s) => s.session.cwd);
  const { prs, error, loading } = useList();
  const slot = useSlot('page-github-action');
  const refresh = <IconButton icon="refresh" label="Refresh" size="sm" spin={loading} disabled={loading} onClick={() => load(cwd, true)} />;
  return (
    <div className="wk"><div className="wk-scroll"><div className="mt-page">
      {slot ? createPortal(refresh, slot) : <Section label="Pull requests" count={loading && !prs.length ? undefined : prs.length} action={refresh} />}
      {error ? (
        <Problem error={error} />
      ) : !prs.length ? (
        !loading && <EmptyState size="sm" title="No pull requests" />
      ) : (
        <>
          <PrGroup title="Waiting for my review" empty="No pull requests waiting for you" prs={prs.filter((p) => p.reviewRequested)} onOpen={(p) => onOpen(p.number)} />
          <PrGroup title="My pull requests" empty="No pull requests of yours" prs={prs.filter((p) => p.mine)} onOpen={(p) => onOpen(p.number)} />
          <PrGroup title="All open" empty="No open pull requests" prs={prs} onOpen={(p) => onOpen(p.number)} />
        </>
      )}
    </div></div></div>
  );
}

export function GitHub() {
  const cwd = useStore((s) => s.session.cwd);
  const { prs } = useList();
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    setOpen(null);
    void load(cwd).then(() => load(cwd, true));
  }, [cwd]);
  useEffect(() => {
    setViewOpen(true);
    return () => setViewOpen(false);
  }, []);
  const pr = prs.find((p) => p.number === open);
  const root = useRef<HTMLDivElement>(null);
  const back = useRef<number | null>(null);
  useEffect(() => {
    if (open !== null || back.current === null) return;
    root.current?.querySelector<HTMLElement>(`[data-pr="${back.current}"]`)?.focus();
    back.current = null;
  }, [open]);

  return (
    <div className="gh" ref={root}>
      {pr ? <Detail key={pr.number} pr={pr} onBack={() => { back.current = pr.number; setOpen(null); }} /> : <PrList onOpen={setOpen} />}
    </div>
  );
}

function Review({ r }: { r: PullRequestDetail['reviews'][number] }) {
  return (
    <>
      <Row plain leading={<Avatar login={r.author} />} title={r.author} meta={ago(r.at)} trailing={<StateChip state={r.state} />} />
      {r.body && <div className="gh-pad"><Markdown text={r.body} /></div>}
    </>
  );
}

type Act = (label: string, path: string, body: object) => Promise<boolean>;

const mergeWord = (method: string) => (method === 'merge' ? 'merge commit' : method);

function ActionBar({ pr, busy, act, confirm, method, setMethod }: { pr: PullRequest; busy: boolean; act: Act; confirm: (c: ConfirmRequest) => void; method: string; setMethod: (m: string) => void }) {
  const [text, setText] = useState('');
  const label = useStore((s) => providerLabel(s.session.provider));
  const needsText = !text.trim();
  const review = async (event: string) => (await act(event, 'review', { event, body: text })) && setText('');
  const approve = () => confirm({ title: `Approve #${pr.number}?`, detail: pr.title, action: 'Approve', icon: 'check', run: () => review('approve') });
  const merge = () =>
    confirm({
      title: `Merge #${pr.number}?`,
      detail: pr.title,
      warning: `Merges ${pr.branch} (${mergeWord(method)}).`,
      action: 'Merge',
      icon: 'git-merge',
      run: () => act('merge', 'merge', { method }),
    });
  const askReview = () => askChat(`/code-review ${pr.number}`);

  return (
    <div className="gh-actionbar">
      <textarea className="gh-text" placeholder="Leave a comment" aria-label="Comment" value={text} rows={2} onChange={(e) => setText(e.target.value)} />
      <div className="gh-actions">
        <Button size="sm" variant="filled" icon="check" disabled={busy} onClick={approve}>Approve</Button>
        <Button size="sm" icon="request-changes" disabled={busy || needsText} title={needsText ? 'Write a comment first' : ''} onClick={() => review('request_changes')}>Request changes</Button>
        <Button size="sm" icon="comment" disabled={busy || needsText} title={needsText ? 'Write a comment first' : ''} onClick={() => review('comment')}>Comment</Button>
      </div>
      <div className="gh-actions">
        <span className="gh-merge">
          <Button size="sm" icon="git-merge" disabled={busy} onClick={merge}>Merge</Button>
          <select value={method} onChange={(e) => setMethod(e.target.value)} title="Merge method">
            <option value="squash">Squash</option>
            <option value="merge">Merge commit</option>
            <option value="rebase">Rebase</option>
          </select>
        </span>
        <Button size="sm" icon="git-branch" disabled={busy} title={`Check out ${pr.branch} in this folder`} onClick={() => act('checkout', 'checkout', {})}>Checkout</Button>
        <Button size="sm" icon="sparkle" className="gh-claude" title="Send a review prompt to the chat" onClick={askReview}>Ask {label} to review</Button>
      </div>
    </div>
  );
}

function Detail({ pr, onBack }: { pr: PullRequest; onBack: () => void }) {
  const cwd = useStore((s) => s.session.cwd);
  const [d, setD] = useState<PullRequestDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const [method, setMethod] = useState('squash');
  const diffs = useMemo(() => splitDiff(d?.diff ?? ''), [d?.diff]);

  const fetchDetail = () => fetchPull(pr.number).then(setD, (e) => setError(errText(e)));
  useEffect(() => void fetchDetail(), []);

  const act: Act = async (label, path, body) => {
    setBusy(label);
    setError('');
    try {
      await actOnPull(pr.number, path, body);
      await Promise.all([fetchDetail(), load(cwd, true)]);
      return true;
    } catch (e) {
      setError(errText(e));
      return false;
    } finally {
      setBusy('');
    }
  };

  const fix = async (c: PullRequestDetail['checks'][number]) => {
    setBusy(`fix:${c.name}`);
    setError('');
    try {
      const { cwd, text } = await fixPull(pr.number, c.name, c.url);
      showChat();
      newChat({ cwd, text });
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy('');
    }
  };

  const armed = pr.autoMerge;
  const on = !!armed && !armed.error;
  const autoMerge = (on: boolean) => act('automerge', 'automerge', { on, method });
  const toggleAutoMerge = () =>
    on
      ? autoMerge(false)
      : setAsk({
          title: `Merge #${pr.number} when its checks pass?`,
          detail: pr.title,
          warning: `Merges ${pr.branch} (${mergeWord(method)}) once every check on the latest commit passes.`,
          action: 'Turn on',
          icon: 'git-merge',
          run: () => autoMerge(true),
        });

  return (
    <div className="gh-detail">
      <div className="gh-bar">
        <IconButton icon="arrow-left" label="Back" small autoFocus onClick={onBack} />
        <span className="gh-num">#{pr.number}</span>
        <span className="spacer" />
        <IconButton icon="open" label="Open on GitHub" small href={pr.url} />
      </div>
      <div className="gh-scroll">
        <div className="as-group gh-group">
          <Row
            plain
            lines={2}
            leading={<Avatar login={pr.author} />}
            title={pr.title}
            meta={`${pr.author} · ${pr.branch} · ${ago(pr.updatedAt)}`}
            trailing={<><Counts a={pr.additions} d={pr.deletions} />{pr.draft ? <span className="chip outline pill sm">Draft</span> : <StateChip state={pr.review} />}</>}
          />
          <Row
            plain
            title="Merge when checks pass"
            meta={!armed ? 'Off' : armed.error ? `Merge failed · ${armed.error}` : armed.note}
            trailing={<Button size="sm" variant="plain" disabled={!!busy} onClick={toggleAutoMerge}>{on ? 'Turn off' : 'Turn on'}</Button>}
          />
          <Row
            plain
            title="Archive chat when merged or closed"
            meta={pr.archiveChat ? 'Moves its chats to the bin' : 'Off'}
            trailing={<Button size="sm" variant="plain" disabled={!!busy} onClick={() => act('archive', 'archive', { on: !pr.archiveChat })}>{pr.archiveChat ? 'Turn off' : 'Turn on'}</Button>}
          />
        </div>
        {busy && <div className="muted small gh-pad" role="status"><Icon name="loading" small spin /> Running {busy.replace('_', ' ')}…</div>}
        {error && <div className="gh-error" role="alert"><Icon name="error" small /> {error}</div>}

        {!d ? (
          !error && <div className="gh-pad"><Skeleton /></div>
        ) : (
          <>
            <Findings target={String(pr.number)} />
            <Section label="Description" />
            <div className="as-group gh-group">
              <div className="gh-pad">{d.body.trim() ? <Markdown text={d.body} /> : <EmptyState size="sm" title="No description" />}</div>
            </div>
            <Section label="Checks" count={d.checks.length} />
            <div className="as-group gh-group">
              {d.checks.map((c, i) => <Row key={i} href={c.url || undefined} plain={!c.url} leading={<CheckIcon state={c.state} />} title={c.name} action={c.state === 'failure' && <Button size="sm" icon="sparkle" disabled={!!busy} onClick={() => void fix(c)}>Fix with Claude</Button>} />)}
              {!d.checks.length && <EmptyState size="sm" title="No checks" />}
            </div>
            <Section label="Reviews" count={d.reviews.length} />
            <div className="as-group gh-group">
              {d.reviews.map((r, i) => <Review key={i} r={r} />)}
              {!d.reviews.length && <EmptyState size="sm" title="No reviews" />}
            </div>
            <Section label="Commits" count={d.commits.length} />
            <div className="as-group gh-group">
              {d.commits.map((c) => <Row key={c.oid} plain title={c.message} meta={c.oid.slice(0, 7)} />)}
              {!d.commits.length && <EmptyState size="sm" title="No commits" />}
            </div>
            <Section label="Files changed" count={d.files.length} />
            <div className="as-group gh-group">
              <Files files={d.files} diffs={diffs} />
              {!d.files.length && <EmptyState size="sm" title="No files" />}
            </div>
          </>
        )}
      </div>
      <ActionBar pr={pr} busy={!!busy} act={act} confirm={setAsk} method={method} setMethod={setMethod} />
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
    </div>
  );
}
