import { useEffect, useMemo, useState } from 'react';
import { nameHueVar } from '../../../shared/text/nameHue';
import { useStore } from '../app/store';
import { Icon } from '../ui/Icon';
import {
  Confirm,
  type ConfirmRequest,
  cssVars,
  Button,
  IconButton,
  EmptyState,
  ListRow,
  SectionHeader,
  Select,
  Skeleton,
  TextField,
  Tooltip,
} from '../ui';
import { Findings } from './Findings';
import { Markdown } from '../chat/Chat';
import { Counts, Files, splitDiff } from '../ui/code/DiffFiles';
import { CheckIcon, StateChip, load } from './pulls';
import { actOnPull, fetchPull, fixPull } from './opsApi';
import { newChat } from '../app/newChat';
import type { PullRequest, PullRequestDetail } from '../../../shared/protocol';
import { errText } from '../../../shared/util';
import { ago, showChat } from '../ui/util';
import { askChat } from '../chat/chatActions';
import { providerLabel } from '../../../shared/workspace/providers';
import { autoMergeAsk, autoMergeMeta, autoMergeOn, initials, mergeWord } from './githubLogic';

type Check = PullRequestDetail['checks'][number];

const Avatar = ({ login }: { login: string }) => (
  <Tooltip text={login}>
    <span className="gh-avatar" style={cssVars({ '--h': nameHueVar(login) })}>
      {initials(login)}
    </span>
  </Tooltip>
);

function Review({ r }: { r: PullRequestDetail['reviews'][number] }) {
  return (
    <>
      <ListRow
        size="nav"
        icon={<Avatar login={r.author} />}
        label={r.author}
        description={ago(r.at)}
        trailing={<StateChip state={r.state} />}
      />
      {r.body && (
        <div className="gh-pad">
          <Markdown text={r.body} />
        </div>
      )}
    </>
  );
}

type Act = (label: string, path: string, body: object) => Promise<boolean>;

function ActionBar({
  pr,
  busy,
  act,
  confirm,
  method,
  setMethod,
}: {
  pr: PullRequest;
  busy: boolean;
  act: Act;
  confirm: (c: ConfirmRequest) => void;
  method: string;
  setMethod: (m: string) => void;
}) {
  const [text, setText] = useState('');
  const label = useStore((s) => providerLabel(s.session.provider));
  const needsText = !text.trim();
  const review = async (event: string) => (await act(event, 'review', { event, body: text })) && setText('');
  const approve = () =>
    confirm({
      title: `Approve #${pr.number}?`,
      detail: pr.title,
      action: 'Approve',
      icon: 'check',
      run: () => review('approve'),
    });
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
      <TextField
        bare
        multiline
        className="gh-text"
        placeholder="Leave a comment"
        aria-label="Comment"
        value={text}
        rows={2}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="gh-actions">
        <Button small variant="primary" icon="check" disabled={busy} onClick={approve}>
          Approve
        </Button>
        <Button
          small
          icon="request-changes"
          disabled={busy || needsText}
          title={needsText ? 'Write a comment first' : ''}
          onClick={() => review('request_changes')}
        >
          Request changes
        </Button>
        <Button
          small
          icon="comment"
          disabled={busy || needsText}
          title={needsText ? 'Write a comment first' : ''}
          onClick={() => review('comment')}
        >
          Comment
        </Button>
      </div>
      <div className="gh-actions">
        <span className="gh-merge">
          <Button small icon="git-merge" disabled={busy} onClick={merge}>
            Merge
          </Button>
          <Tooltip text="Merge method">
            <Select bare value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="squash">Squash</option>
              <option value="merge">Merge commit</option>
              <option value="rebase">Rebase</option>
            </Select>
          </Tooltip>
        </span>
        <Button
          small
          icon="git-branch"
          disabled={busy}
          title={`Check out ${pr.branch} in this folder`}
          onClick={() => act('checkout', 'checkout', {})}
        >
          Checkout
        </Button>
        <Button small icon="sparkle" className="gh-claude" title="Send a review prompt to the chat" onClick={askReview}>
          Ask {label} to review
        </Button>
      </div>
    </div>
  );
}

// The detail fetch plus the busy and error state every action on the pull request shares.
function usePullDetail(pr: PullRequest) {
  const cwd = useStore((s) => s.session.cwd);
  const [d, setD] = useState<PullRequestDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const fetchDetail = () => fetchPull(pr.number).then(setD, (e) => setError(errText(e)));
  useEffect(() => void fetchDetail(), []);

  const run = async (label: string, work: () => Promise<unknown>) => {
    setBusy(label);
    setError('');
    try {
      await work();
      return true;
    } catch (e) {
      setError(errText(e));
      return false;
    } finally {
      setBusy('');
    }
  };

  const act: Act = (label, path, body) =>
    run(label, async () => {
      await actOnPull(pr.number, path, body);
      await Promise.all([fetchDetail(), load(cwd, true)]);
    });

  const fix = (c: Check) =>
    run(`fix:${c.name}`, async () => {
      const { cwd, text } = await fixPull(pr.number, c.name, c.url);
      showChat();
      newChat({ cwd, text });
    });

  return { d, error, busy, act, fix };
}

function DetailSettings({
  pr,
  busy,
  act,
  confirm,
  method,
}: {
  pr: PullRequest;
  busy: boolean;
  act: Act;
  confirm: (c: ConfirmRequest) => void;
  method: string;
}) {
  const on = autoMergeOn(pr.autoMerge);
  const autoMerge = (on: boolean) => act('automerge', 'automerge', { on, method });
  const toggleAutoMerge = () =>
    on ? autoMerge(false) : confirm({ ...autoMergeAsk(pr, method), run: () => autoMerge(true) });
  return (
    <div className="as-group gh-group">
      <ListRow
        size="nav"
        icon={<Avatar login={pr.author} />}
        label={pr.title}
        description={`${pr.author} · ${pr.branch} · ${ago(pr.updatedAt)}`}
        trailing={
          <>
            <Counts a={pr.additions} d={pr.deletions} />
            {pr.draft ? <span className="chip outline pill sm">Draft</span> : <StateChip state={pr.review} />}
          </>
        }
      />
      <ListRow
        size="nav"
        label="Merge when checks pass"
        description={autoMergeMeta(pr.autoMerge)}
        trailing={
          <Button small variant="ghost" disabled={busy} onClick={toggleAutoMerge}>
            {on ? 'Turn off' : 'Turn on'}
          </Button>
        }
      />
      <ListRow
        size="nav"
        label="Archive chat when merged or closed"
        description={pr.archiveChat ? 'Moves its chats to the bin' : 'Off'}
        trailing={
          <Button
            small
            variant="ghost"
            disabled={busy}
            onClick={() => act('archive', 'archive', { on: !pr.archiveChat })}
          >
            {pr.archiveChat ? 'Turn off' : 'Turn on'}
          </Button>
        }
      />
    </div>
  );
}

function DetailSections({
  pr,
  d,
  busy,
  fix,
}: {
  pr: PullRequest;
  d: PullRequestDetail;
  busy: boolean;
  fix: (c: Check) => Promise<boolean>;
}) {
  const diffs = useMemo(() => splitDiff(d.diff ?? ''), [d.diff]);
  return (
    <>
      <Findings target={String(pr.number)} />
      <SectionHeader label="Description" />
      <div className="as-group gh-group">
        <div className="gh-pad">
          {d.body.trim() ? <Markdown text={d.body} /> : <EmptyState look="line" size="sm" title="No description" />}
        </div>
      </div>
      <SectionHeader label="Checks" count={d.checks.length} />
      <div className="as-group gh-group">
        {d.checks.map((c, i) => (
          <ListRow
            size="nav"
            key={i}
            href={c.url || undefined}
            icon={<CheckIcon state={c.state} />}
            label={c.name}
            actions={
              c.state === 'failure' && (
                <Button small icon="sparkle" disabled={busy} onClick={() => void fix(c)}>
                  Fix with Claude
                </Button>
              )
            }
          />
        ))}
        {!d.checks.length && <EmptyState look="line" size="sm" title="No checks" />}
      </div>
      <SectionHeader label="Reviews" count={d.reviews.length} />
      <div className="as-group gh-group">
        {d.reviews.map((r, i) => (
          <Review key={i} r={r} />
        ))}
        {!d.reviews.length && <EmptyState look="line" size="sm" title="No reviews" />}
      </div>
      <SectionHeader label="Commits" count={d.commits.length} />
      <div className="as-group gh-group">
        {d.commits.map((c) => (
          <ListRow size="nav" key={c.oid} label={c.message} description={c.oid.slice(0, 7)} />
        ))}
        {!d.commits.length && <EmptyState look="line" size="sm" title="No commits" />}
      </div>
      <SectionHeader label="Files changed" count={d.files.length} />
      <div className="as-group gh-group">
        <Files files={d.files} diffs={diffs} />
        {!d.files.length && <EmptyState look="line" size="sm" title="No files" />}
      </div>
    </>
  );
}

export function PullDetail({ pr, onBack }: { pr: PullRequest; onBack: () => void }) {
  const { d, error, busy, act, fix } = usePullDetail(pr);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const [method, setMethod] = useState('squash');

  return (
    <div className="gh-detail">
      <div className="gh-bar">
        <IconButton icon="arrow-left" label="Back" autoFocus onClick={onBack} />
        <span className="gh-num">#{pr.number}</span>
        <span className="spacer" />
        <IconButton icon="open" label="Open on GitHub" href={pr.url} />
      </div>
      <div className="gh-scroll">
        <DetailSettings pr={pr} busy={!!busy} act={act} confirm={setAsk} method={method} />
        {busy && (
          <div className="muted small gh-pad" role="status">
            <Icon name="loading" small spin /> Running {busy.replace('_', ' ')}…
          </div>
        )}
        {error && (
          <div className="gh-error" role="alert">
            <Icon name="error" small /> {error}
          </div>
        )}
        {d ? (
          <DetailSections pr={pr} d={d} busy={!!busy} fix={fix} />
        ) : (
          !error && (
            <div className="gh-pad">
              <Skeleton />
            </div>
          )
        )}
      </div>
      <ActionBar pr={pr} busy={!!busy} act={act} confirm={setAsk} method={method} setMethod={setMethod} />
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
    </div>
  );
}
