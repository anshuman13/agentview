import { useEffect, useState } from 'react';
import type { BranchPr } from '../../../../shared/protocol';
import { fetchBranchPrs } from './gitApi';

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

// `end` past `line` links the range `#L<line>-L<end>`.
export const githubFile = (remote: string | undefined, hash: string, path: string, line?: number, end?: number) =>
  link(remote, `blob/${hash}/${segments(path)}${line ? `#L${line}${end && end > line ? `-L${end}` : ''}` : ''}`);

export const githubBranch = (remote: string | undefined, branch: string) => link(remote, `tree/${segments(branch)}`);

// A new pull request from `head`; without a known `base` GitHub compares against the default branch.
export const githubCompare = (remote: string | undefined, base: string | undefined, head: string) =>
  link(remote, `compare/${base ? `${segments(base)}...` : ''}${segments(head)}?expand=1`);

export type TextPart = string | { text: string; url: string };

// `#12` and `GH-12` as links to the issue (GitHub redirects a pull request's number there); none inside a word or sha.
export function autolinks(text: string, remote: string | undefined): TextPart[] {
  const repo = githubRepo(remote);
  if (!repo) return [text];
  const parts: TextPart[] = [];
  let at = 0;
  for (const m of text.matchAll(/(?<![\w#&/-])(?:#|GH-)(\d+)(?![\w-])/g)) {
    if (m.index > at) parts.push(text.slice(at, m.index));
    parts.push({ text: m[0], url: `${repo}/issues/${m[1]}` });
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

// The pull request a merge ("Merge pull request #12 ...") or squash ("... (#12)") subject names.
export function githubPull(remote: string | undefined, subject: string) {
  const n = subject.match(/^Merge pull request #(\d+)\b/)?.[1] ?? subject.match(/\(#(\d+)\)$/)?.[1];
  return n ? link(remote, `pull/${n}`) : undefined;
}

let shared: { key: string; prs: Promise<BranchPr[]> } | undefined;

// The open pull requests by branch; the graph and the ref lists share one fetch per reload, and a failure shows none.
export function useBranchPrs(reload: string) {
  const [prs, setPrs] = useState<BranchPr[]>([]);
  useEffect(() => {
    if (!reload) return;
    if (shared?.key !== reload) shared = { key: reload, prs: fetchBranchPrs().catch(() => []) };
    let live = true;
    void shared.prs.then((p) => live && setPrs(p));
    return () => {
      live = false;
    };
  }, [reload]);
  return prs;
}

// The pull request of a graph ref: a local branch by its name, a remote one as `origin/<branch>`.
export function refPr(prs: BranchPr[], kind: string, name: string) {
  const branch =
    kind === 'remote' ? name.match(/^origin\/(.+)$/)?.[1] : kind === 'tag' || kind === 'stash' ? undefined : name;
  return branch === undefined ? undefined : prs.find((p) => p.branch === branch);
}
