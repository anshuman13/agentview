// The GitHub web URL of a remote: https, ssh and scp-like forms; undefined for any other host.
export function githubRepo(remote?: string) {
  const m = remote
    ?.trim()
    .match(/^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
  return m ? `https://github.com/${m[1]}/${m[2]}` : undefined;
}

export const githubCommit = (remote: string | undefined, hash: string) => {
  const repo = githubRepo(remote);
  return repo && `${repo}/commit/${hash}`;
};
