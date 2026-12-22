import { ACCOUNT_LABEL, PROFILE_ACCOUNT, type Account, type Provider } from '../protocol.js';

type JobLike = { id: string; profile: string; deleted: number; enabled: number | null; next_run_at: number | null };
type RunLike = {
  profile: string;
  job_id: string | null;
  deleted: number;
  status: string | null;
  started_at: number | null;
  finished_at: number | null;
};

export const runsOf = <R extends RunLike>(runs: R[], j: Pick<JobLike, 'id' | 'profile'>) =>
  runs
    .filter((r) => !r.deleted && r.profile === j.profile && r.job_id === j.id)
    .sort((a, b) => (b.started_at ?? 0) - (a.started_at ?? 0));

type JobAccount = { profile: string; account?: string | null };

export const pickedAccount = (j: JobAccount) =>
  j.account && Object.hasOwn(ACCOUNT_LABEL, j.account) ? (j.account as Account) : null;

export const jobAccount = (j: JobAccount): Account =>
  pickedAccount(j) ?? PROFILE_ACCOUNT[j.profile as keyof typeof PROFILE_ACCOUNT];

// The provider a coding job's chat runs on: the picked one, else Claude.
const PROVIDERS: Provider[] = ['claude', 'openrouter', 'codex'];
export const jobProvider = (j: { provider?: string | null }): Provider =>
  PROVIDERS.includes(j.provider as Provider) ? (j.provider as Provider) : 'claude';

export const jobScan = (j: JobAccount) => {
  const a = pickedAccount(j);
  return a ? `jobs:${j.profile}:${a}` : `jobs:${j.profile}`;
};

export const queued = (j: JobLike, runs: RunLike[], now: number) =>
  j.next_run_at != null && j.next_run_at <= now && !runsOf(runs, j).some((r) => r.status === 'running');
