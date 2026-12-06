import { useEffect, useRef, useState } from 'react';
import { send, useStore } from '../app/store';
import { Icon } from '../ui/Icon';
import { IconButton, EmptyState, ListRow, RowList, SectionHeader } from '../ui';
import { CheckIcon, StateChip, load, setViewOpen, useList } from './pulls';
import type { PullRequest } from '../../../shared/protocol';
import { ago } from '../ui/util';
import { setupFor } from './githubLogic';
import { PullDetail } from './PullDetail';
import '../styles/features/wiki.css';
import '../styles/features/meetings.css';
import '../styles/features/github.css';

function PrRow({ pr, onOpen }: { pr: PullRequest; onOpen: () => void }) {
  const chat = useStore((s) => s.live.find((c) => c.pr === pr.number));
  return (
    <ListRow
      size="nav"
      data-pr={pr.number}
      onClick={onOpen}
      icon={<CheckIcon state={pr.checks} />}
      label={pr.title}
      description={`#${pr.number} · ${pr.author} · ${pr.branch}${pr.autoMerge ? ' · Auto-merge' : ''} · ${ago(pr.updatedAt)}`}
      trailing={pr.draft ? <span className="gh-draft">Draft</span> : <StateChip state={pr.review} />}
      actions={
        chat && (
          <IconButton
            icon="comment"
            label={`Open the chat that created this pull request: ${chat.title}`}
            onClick={() => send({ type: 'view', id: chat.id })}
          />
        )
      }
    />
  );
}

function PrGroup({
  title,
  empty,
  prs,
  onOpen,
}: {
  title: string;
  empty: string;
  prs: PullRequest[];
  onOpen: (p: PullRequest) => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section>
      <SectionHeader label={title} count={prs.length} open={open} onToggle={() => setOpen(!open)} />
      {open &&
        (prs.length ? (
          prs.map((p) => <PrRow key={p.number} pr={p} onOpen={() => onOpen(p)} />)
        ) : (
          <EmptyState look="line" title={empty} />
        ))}
    </section>
  );
}

function Problem({ error }: { error: string }) {
  const setup = setupFor(error);
  if (!setup)
    return (
      <div className="gh-error" role="alert">
        <Icon name="error" small /> {error}
      </div>
    );
  return (
    <EmptyState
      look="line"
      size="md"
      icon={setup.icon}
      title={setup.title}
      hint={
        <>
          {setup.text}
          {setup.cmd && <pre className="gh-cmd">{setup.cmd}</pre>}
        </>
      }
    />
  );
}

function PrList({ onOpen }: { onOpen: (n: number) => void }) {
  const cwd = useStore((s) => s.session.cwd);
  const { prs, error, loading } = useList();
  const refresh = (
    <IconButton icon="refresh" label="Refresh" spin={loading} disabled={loading} onClick={() => load(cwd, true)} />
  );
  return (
    <RowList label="Pull requests" className="gh-scroll">
      <SectionHeader label="Pull requests" count={loading && !prs.length ? undefined : prs.length} actions={refresh} />
      {error ? (
        <Problem error={error} />
      ) : !prs.length ? (
        !loading && <EmptyState look="line" size="sm" title="No pull requests" />
      ) : (
        <>
          <PrGroup
            title="Waiting for my review"
            empty="No pull requests waiting for you"
            prs={prs.filter((p) => p.reviewRequested)}
            onOpen={(p) => onOpen(p.number)}
          />
          <PrGroup
            title="My pull requests"
            empty="No pull requests of yours"
            prs={prs.filter((p) => p.mine)}
            onOpen={(p) => onOpen(p.number)}
          />
          <PrGroup title="All open" empty="No open pull requests" prs={prs} onOpen={(p) => onOpen(p.number)} />
        </>
      )}
    </RowList>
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
      {pr ? (
        <PullDetail
          key={pr.number}
          pr={pr}
          onBack={() => {
            back.current = pr.number;
            setOpen(null);
          }}
        />
      ) : (
        <PrList onOpen={setOpen} />
      )}
    </div>
  );
}
