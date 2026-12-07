import { useEffect } from 'react';
import type { CheckState, PullRequest } from '../../../shared/protocol';
import { errText } from '../../../shared/util';
import { useStore } from '../app/store';
import { Icon } from '../ui/Icon';
import { createStore } from '../ui/hooks/createStore';
import { Counts } from '../ui/code/DiffFiles';
import { fetchPulls } from './opsApi';
import '../styles/features/github.css';
import { Tooltip } from '../ui';

type List = { cwd: string; prs: PullRequest[]; error: string; loading: boolean };
const list = createStore<List>({ cwd: '', prs: [], error: '', loading: false });
const setList = list.patch;
export const useList = () => list.use();

let inflight = '';
let latest = 0;
export async function load(cwd: string, fresh = false) {
  if (!cwd || (inflight === cwd && !fresh)) return;
  inflight = cwd;
  const req = ++latest;
  setList(list.get().cwd === cwd ? { loading: true } : { cwd, prs: [], error: '', loading: true });
  try {
    const prs = await fetchPulls(fresh);
    if (req === latest) setList({ prs, error: '', loading: false });
  } catch (e) {
    if (req === latest) setList({ prs: [], error: errText(e), loading: false });
  } finally {
    if (req === latest) inflight = '';
  }
}

const CHECKS: Record<CheckState, [string, string]> = {
  success: ['pass', 'Checks passed'],
  failure: ['error', 'Checks failed'],
  pending: ['circle-filled', 'Checks running'],
  none: ['circle-outline', 'No checks'],
};
const REVIEW: Record<string, [string, string]> = {
  APPROVED: ['Approved', 'st-ok'],
  CHANGES_REQUESTED: ['Changes requested', 'st-warn'],
  REVIEW_REQUIRED: ['Review required', 'st-warn'],
  COMMENTED: ['Commented', ''],
  DISMISSED: ['Dismissed', ''],
  PENDING: ['Pending', 'st-warn'],
};
// The PR part of a chat row, as on the phone: "#12 · Draft" or "#12 · Approved".
export const prText = (n: number, pr?: Pick<PullRequest, 'draft' | 'review'>) => {
  const state = pr && (pr.draft ? 'Draft' : REVIEW[pr.review]?.[0]);
  return state ? `#${n} · ${state}` : `#${n}`;
};
export const CheckIcon = ({ state }: { state: CheckState }) => (
  <Tooltip text={CHECKS[state][1]}>
    <span className={`gh-check ${state}`}>
      <Icon name={CHECKS[state][0]} small />
    </span>
  </Tooltip>
);
export const StateChip = ({ state }: { state: string }) => {
  const r = REVIEW[state];
  return r ? <span className={`chip pill sm ${r[1] || 'outline'}`}>{r[0]}</span> : null;
};

// The cached PR list of a repo, loaded once per cwd, for rows outside this pane.
export function usePullRequests(cwd: string) {
  const l = useList();
  // biome-ignore lint/correctness/useExhaustiveDependencies: loads once per cwd; l.cwd is read from that render
  useEffect(() => {
    if (cwd && l.cwd !== cwd) void load(cwd);
  }, [cwd]);
  return l.cwd === cwd ? l.prs : [];
}

// A chat's PR as a link with its check icon, for the chat row and the chat header.
export function ChatPr({
  n,
  checks,
  cwd,
  className = 'chat-pr',
  short,
}: {
  n: number;
  short?: boolean;
  checks?: CheckState;
  cwd: string;
  className?: string;
}) {
  const pr = usePullRequests(cwd).find((p) => p.number === n);
  const state = pr?.checks ?? checks;
  const icon = state && state !== 'none' && <CheckIcon state={state} />;
  return pr ? (
    <a className={className} href={pr.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
      {short ? `#${n}` : prText(n, pr)}
      {icon}
    </a>
  ) : (
    <span className={className}>
      #{n}
      {icon}
    </span>
  );
}

export const PullState = ({ pr }: { pr: PullRequest }) => (
  <span className="gh-state">
    <CheckIcon state={pr.checks} />
    {pr.draft ? <span className="chip outline pill sm">Draft</span> : <StateChip state={pr.review} />}
    <Counts a={pr.additions} d={pr.deletions} />
  </span>
);

let viewOpen = false;
export const setViewOpen = (v: boolean) => {
  viewOpen = v;
};

export function GitHubBadge() {
  const cwd = useStore((s) => s.session.cwd);
  const { prs } = useList();
  useEffect(() => {
    void load(cwd);
    const t = setInterval(() => !document.hidden && load(cwd, viewOpen), 5 * 60_000);
    return () => clearInterval(t);
  }, [cwd]);
  const n = prs.filter((p) => p.reviewRequested).length;
  return n > 0 ? <span className="badge">{n}</span> : null;
}
