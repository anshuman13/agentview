import { assertNever } from '../../../shared/util.js';
import os from 'node:os';
import path from 'node:path';
import {
  ATTENTION_LABEL,
  type AttentionItem,
  type AttentionKind,
  type DeployStatus,
  type GitStatus,
  type PullRequest,
} from '../../../shared/protocol.js';
import { listIssues, listPrs, type Issue } from './github.js';
import { gitStatus } from '../workspace/git.js';
import { deployWatch } from './deploy.js';
import { post } from './notify.js';
import { readJson, writeJson } from '../../../shared/node/json.js';

const FILE = path.join(os.homedir(), '.agentview/attention.json');
const FIXES = path.join(os.homedir(), '.agentview/autofix.json');
const EVERY = 15 * 60_000;
const EDIT_AGE = 10 * 60_000;
const STALE_AFTER = 2 * 24 * 60 * 60_000;
const FORGET = 7 * 24 * 60 * 60_000;
const LAST = new Set<AttentionKind>(['review', 'stale']);

function promptFor(
  kind: Exclude<AttentionKind, 'commit' | 'deploy'>,
  p: { number: number; title: string; url: string; branch?: string },
) {
  const n = p.number;
  const ref = `#${n} "${p.title}" (${p.url})`;
  switch (kind) {
    case 'ci':
      return `Checks are failing on my PR ${ref}. Run \`gh pr checks ${n}\`, read the failing logs with \`gh run view <id> --log-failed\`, find the cause and fix it on branch ${p.branch}. Do not push until you have told me what you changed.`;
    case 'changes':
      return `A reviewer requested changes on my PR ${ref}. Read the review with \`gh pr view ${n} --comments\` and \`gh api repos/{owner}/{repo}/pulls/${n}/comments\`, address each point on branch ${p.branch} and summarise what you changed. Do not reply on GitHub.`;
    case 'review':
      return `/code-review ${n}`;
    case 'ready':
      return `My PR ${ref} is approved and green. Read \`gh pr view ${n}\` and \`gh pr diff ${n}\`, check nothing looks unsafe to merge, and tell me. Do not merge.`;
    case 'stale':
      return `My PR ${ref} has had no activity for days. Check \`gh pr view ${n}\` for requested reviewers and comments, check \`gh pr view ${n} --json mergeable,mergeStateStatus\` for conflicts, and tell me who to ping or what to do. Do not post anything to GitHub.`;
    case 'issue':
      return `Issue ${ref} is assigned to me. Read it with \`gh issue view ${n} --comments\`, find the relevant code and propose a plan to fix it. Wait for my go before changing files.`;
    default:
      return assertNever(kind);
  }
}

export function itemsFor(cwd: string, prs: PullRequest[], issues: Issue[], now = Date.now()): AttentionItem[] {
  const repo = path.basename(cwd);
  const out: AttentionItem[] = [];
  const add = (
    kind: Exclude<AttentionKind, 'commit' | 'deploy'>,
    p: { number: number; title: string; url: string; branch?: string; sha?: string },
  ) =>
    out.push({
      id: `${kind}:${p.url}`,
      kind,
      repo,
      cwd,
      number: p.number,
      title: p.title,
      url: p.url,
      since: now,
      prompt: promptFor(kind, p),
      sha: p.sha,
    });
  for (const p of prs) for (const kind of prKinds(p, now)) add(kind, p);
  for (const i of issues) add('issue', i);
  return out;
}

// The attention kinds one pull request raises, in the order they are listed.
function prKinds(p: PullRequest, now: number) {
  const kinds: Exclude<AttentionKind, 'commit' | 'deploy' | 'issue'>[] = [];
  if (p.mine && p.checks === 'failure') kinds.push('ci');
  if (p.mine && p.review === 'CHANGES_REQUESTED') kinds.push('changes');
  if (p.reviewRequested && !p.mine) kinds.push('review');
  if (p.mine && !p.draft && p.review === 'APPROVED' && (p.checks === 'success' || p.checks === 'none'))
    kinds.push('ready');
  if (
    p.mine &&
    !p.draft &&
    !['APPROVED', 'CHANGES_REQUESTED'].includes(p.review) &&
    now - Date.parse(p.updatedAt) > STALE_AFTER
  )
    kinds.push('stale');
  return kinds;
}

export type Edited = { cwd: string; chatId: string; at: number };
export type Sources = { cwds: string[]; edited: Edited[] };

// An idle chat left changes in the tree a while ago and nobody committed them.
export function commitItem(e: Edited, status: GitStatus, now = Date.now()): AttentionItem | null {
  if (!status.files.length || now - e.at < EDIT_AGE) return null;
  const repo = path.basename(e.cwd);
  const n = status.files.length;
  const title = `${n} changed file${n === 1 ? '' : 's'} on ${status.branch || 'detached HEAD'}`;
  const prompt = `There are uncommitted changes in ${repo} (${title}) from an earlier chat. Run \`git status\` and \`git diff\`, review them and propose a commit message. Do not commit until I confirm.`;
  return {
    id: `commit:${e.cwd}`,
    kind: 'commit',
    repo,
    cwd: e.cwd,
    number: 0,
    title,
    url: '',
    since: now,
    prompt,
    chatId: e.chatId,
  };
}

// The newest deployment of an environment ended in failure or error. Pending and inactive ones are left alone.
export function deployItems(cwd: string, d: DeployStatus, now = Date.now()): AttentionItem[] {
  const repo = path.basename(cwd);
  return d.envs.flatMap((e) => {
    const l = e.latest;
    if (!l || !['failure', 'error'].includes(l.state)) return [];
    const sha = l.sha.slice(0, 7);
    const back = e.rollbackTo ? ` or roll back to ${e.rollbackTo.sha.slice(0, 7)}` : '';
    const prompt = `The latest deployment of ${d.app} to ${e.label} failed: ${l.description || l.state} (${l.url}), commit ${sha} by ${l.by}. Read the deploy log at that URL, compare with the deployed commit, and tell me whether to fix forward${back}. Do not deploy or roll back yourself.`;
    return [
      {
        id: `deploy:${d.repo}:${e.name}:${l.id}`,
        kind: 'deploy' as const,
        repo,
        cwd,
        number: 0,
        title: `${e.label}: ${l.description || l.state} (${sha})`,
        url: l.url,
        since: now,
        prompt,
      },
    ];
  });
}

type Saved = { seen: Record<string, number>; dismissed: string[]; autofix?: string[] | false };

let items: AttentionItem[] = [];
let seen = new Map<string, number>();
let dismissed = new Set<string>();
let autofix: string[] | false = false;
let fixer: ((item: AttentionItem) => Promise<string>) | null = null;
let loaded: Promise<void> | null = null;
let onChange: (items: AttentionItem[]) => void = () => {
  // Nobody listens until onAttention sets a listener.
};
let seeded = false;

async function load() {
  const saved: Saved | null = await readJson<Saved | null>(FILE, null);
  seeded = saved !== null;
  seen = new Map(Object.entries(saved?.seen ?? {}));
  dismissed = new Set(saved?.dismissed ?? []);
  autofix = saved?.autofix ?? false;
  fixes = await loadFixes();
}

let saving: Promise<void> = Promise.resolve();

// One write at a time, so a slow write never lands after a newer one.
function save() {
  saving = saving
    .catch(() => {
      // The previous write already failed and was reported to its caller; this write still runs.
    })
    .then(async () => {
      await writeJson(FILE, { seen: Object.fromEntries(seen), dismissed: [...dismissed], autofix } satisfies Saved);
    });
  return saving;
}

export const attention = () => items;

export function onAttention(fn: (items: AttentionItem[]) => void) {
  onChange = fn;
}

// Merges a fresh poll into the known set: new items keep "since", vanished ones free their id so a repeat alerts again.
export function merge(found: AttentionItem[], now = Date.now()) {
  const current = new Map<string, AttentionItem>();
  for (const it of found) if (!current.has(it.id)) current.set(it.id, it);
  const fresh: AttentionItem[] = [];
  for (const it of current.values()) {
    const since = seen.get(it.id);
    if (since === undefined) {
      seen.set(it.id, now);
      fresh.push(it);
    } else it.since = since;
  }
  forgetGone(current, now);
  items = [...current.values()]
    .filter((it) => !dismissed.has(it.id))
    .sort((a, b) => Number(LAST.has(a.kind)) - Number(LAST.has(b.kind)) || b.since - a.since);
  return fresh;
}

// Drops ids gone for the forget period, and their dismissals with them.
function forgetGone(current: Map<string, AttentionItem>, now: number) {
  for (const id of seen.keys()) if (!current.has(id) && now - (seen.get(id) ?? 0) > FORGET) seen.delete(id);
  // A dismissal outlives a missed poll; it goes when the item has been gone for the forget period.
  for (const id of dismissed) if (!current.has(id) && !seen.has(id)) dismissed.delete(id);
}

let fixes = new Map<string, string>();

export async function loadFixes(file = FIXES) {
  return new Map(Object.entries(await readJson<Record<string, string>>(file, {})));
}

// One fix chat per failing head commit; the commit to chat map is kept in autofix.json. The autofix key in attention.json
// lists repo names, an empty list means every repo, false or missing turns it off.
export async function fixCi(
  list: AttentionItem[],
  repos: string[] | false,
  fix: (item: AttentionItem) => Promise<string>,
  started = fixes,
) {
  if (repos === false) return;
  for (const it of list) {
    if (it.kind !== 'ci' || !it.sha) continue;
    if (!started.has(it.sha) && (!repos.length || repos.includes(it.repo)))
      started.set(it.sha, await fix(it).catch(() => ''));
    it.fixing = started.get(it.sha) || undefined;
  }
}

let polling: Promise<AttentionItem[]> | null = null;

export function refreshAttention(src: Sources) {
  polling ??= poll(src).finally(() => {
    polling = null;
  });
  return polling;
}

async function poll(src: Sources) {
  loaded ??= load();
  await loaded;
  const found: AttentionItem[] = [];
  const byCwd = new Map(src.edited.map((e) => [e.cwd, e]));
  await Promise.all([
    ...[...new Set(src.cwds)].map(async (cwd) => {
      try {
        const [prs, issues] = await Promise.all([listPrs(cwd, true), listIssues(cwd).catch(() => [])]);
        found.push(...itemsFor(cwd, prs, issues));
      } catch {
        // gh failing for one repo (no remote, not logged in) leaves it out of this poll.
      }
    }),
    ...[...new Set(src.cwds)].map(async (cwd) => {
      try {
        const d = await deployWatch(cwd);
        if (d) found.push(...deployItems(cwd, d));
      } catch {
        // A repo without deployments or with gh failing has no deploy items this poll.
      }
    }),
    ...[...byCwd.values()].map(async (e) => {
      try {
        const it = commitItem(e, await gitStatus(e.cwd));
        if (it) found.push(it);
      } catch {
        // The folder may be gone or not a git repo any more: no commit item for it.
      }
    }),
  ]);
  const fresh = merge(found);
  if (fixer) {
    const before = fixes.size;
    await fixCi(items, autofix, fixer);
    if (fixes.size !== before)
      await writeJson(FIXES, Object.fromEntries([...fixes].filter(([, chat]) => chat))).catch(() => {
        // The map stays in memory; the next poll that starts a fix writes it again.
      });
  }
  if (seeded)
    for (const it of fresh)
      if (!dismissed.has(it.id))
        post(`${ATTENTION_LABEL[it.kind]} in ${it.repo}`, it.number ? `#${it.number}` : it.repo, it.title);
  seeded = true;
  await save().catch(() => {
    // The state stays in memory and the next save writes it.
  });
  onChange(items);
  return items;
}

export function dismissAttention(id: string) {
  dismissed.add(id);
  items = items.filter((it) => it.id !== id);
  void save().catch(() => {
    // The dismissal stays in memory and the next save writes it.
  });
  onChange(items);
  return items;
}

export function startAttention(src: () => Sources, fix: (item: AttentionItem) => Promise<string>) {
  fixer = fix;
  void refreshAttention(src());
  setInterval(() => void refreshAttention(src()), EVERY).unref();
}
