import type { LiveChat, PullRequest } from '../../../shared/protocol';

export const initials = (login: string) =>
  (login.replace(/^app\//, '').match(/[A-Za-z0-9]+/g) ?? ['?'])
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

const SETUP: Array<{ test: RegExp; icon: string; title: string; text: string; cmd?: string }> = [
  {
    test: /not installed/i,
    icon: 'terminal',
    title: 'GitHub CLI not installed',
    text: 'Install it, then refresh',
    cmd: 'brew install gh',
  },
  {
    test: /not logged in/i,
    icon: 'account',
    title: 'Not signed in to GitHub',
    text: 'Sign in with the GitHub CLI, then refresh',
    cmd: 'gh auth login',
  },
  {
    test: /no GitHub remote/i,
    icon: 'github',
    title: 'No GitHub remote',
    text: 'Open a chat in a folder whose repository lives on GitHub',
  },
];

// The setup step a list error asks for, or undefined when it is a plain error.
export const setupFor = (error: string) => SETUP.find((s) => s.test.test(error));

export const mergeWord = (method: string) => (method === 'merge' ? 'merge commit' : method);

export const autoMergeMeta = (armed: PullRequest['autoMerge']) =>
  !armed ? 'Off' : armed.error ? `Merge failed · ${armed.error}` : armed.note;

// Auto-merge counts as on only while it is armed without an error.
export const autoMergeOn = (armed: PullRequest['autoMerge']) => !!armed && !armed.error;

export const autoMergeAsk = (pr: Pick<PullRequest, 'number' | 'title' | 'branch'>, method: string) => ({
  title: `Merge #${pr.number} when its checks pass?`,
  detail: pr.title,
  warning: `Merges ${pr.branch} (${mergeWord(method)}) once every check on the latest commit passes.`,
  action: 'Turn on',
  icon: 'git-merge',
});

// The chat that made a PR: the same number in the same repository. Both sides carry the server's repoKey, which a
// linked worktree shares with its repo, so two repos with the same PR number never match.
export const prChat = (live: LiveChat[], pr: Pick<PullRequest, 'number' | 'repo'>) =>
  pr.repo ? live.find((c) => c.pr === pr.number && c.prRepo === pr.repo) : undefined;
