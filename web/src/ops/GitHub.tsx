import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { send, useStore } from '../app/store';
import { Icon } from '../ui/Icon';
import { EmptyState } from '../ui/Panel';
import { CheckIcon, StateChip, load, setViewOpen, useList } from './pulls';
import type { PullRequest } from '../../../shared/protocol';
import { ago, pressable, useSlot } from '../ui/util';
import { Row } from '../ui/Row';
import { Section } from '../ui/Section';
import { IconButton } from '../ui/Button';
import { setupFor } from './githubLogic';
import { PullDetail } from './PullDetail';
import '../styles/features/wiki.css';
import '../styles/features/meetings.css';
import '../styles/features/github.css';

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
  const setup = setupFor(error);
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
      {pr ? <PullDetail key={pr.number} pr={pr} onBack={() => { back.current = pr.number; setOpen(null); }} /> : <PrList onOpen={setOpen} />}
    </div>
  );
}
