// The GitHub web URL of a remote: https, ssh and scp-like forms; undefined for any other host.
export function githubRepo(remote?: string) {
  const m = remote
    ?.trim()
    .match(/^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
  return m ? `https://github.com/${m[1]}/${m[2]}` : undefined;
}

// Each path segment encoded, the slashes kept.
const segments = (p: string) => p.split('/').map(encodeURIComponent).join('/');

const link = (remote: string | undefined, rest: string) => {
  const repo = githubRepo(remote);
  return repo && `${repo}/${rest}`;
};

export const githubCommit = (remote: string | undefined, hash: string) => link(remote, `commit/${hash}`);

export const githubFile = (remote: string | undefined, hash: string, path: string, line?: number) =>
  link(remote, `blob/${hash}/${segments(path)}${line ? `#L${line}` : ''}`);

export const githubBranch = (remote: string | undefined, branch: string) => link(remote, `tree/${segments(branch)}`);

// A new pull request from `head`; without a known `base` GitHub compares against the default branch.
export const githubCompare = (remote: string | undefined, base: string | undefined, head: string) =>
  link(remote, `compare/${base ? `${segments(base)}...` : ''}${segments(head)}?expand=1`);
