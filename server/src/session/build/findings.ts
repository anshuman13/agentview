import os from 'node:os';
import path from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import type { Finding, ReviewFindings } from '../../../../shared/protocol.js';
import { specSlug } from '../../../../shared/build/specTasks.js';
import { jsonFile } from '../../../../shared/node/json.js';
import { insideReal } from '../../workspace/files.js';

const FILE = path.join(process.env.AGENTVIEW_FINDINGS_DIR ?? path.join(os.homedir(), '.mekk'), 'findings.json');

// The chat that did a review. Its session finds it again after a restart.
export type Reviewer = { id: string; sessionId: string | null };
// dismissed: those you left, which later reviews leave out too. fixing: sent to the chat, until the next review.
type Kept = { at: number; findings: Finding[]; dismissed: string[]; fixing?: string[]; by?: Reviewer };
type Stored = Record<string, Record<string, Kept>>;

// The server and the agent host both use it, so nothing is held in memory.
const store = jsonFile<Stored>(FILE, {});

export const findingKey = (f: Finding) => `${f.file}:${f.line}:${f.summary.slice(0, 60)}`;

export const reviewTarget = (prompt: string) => {
  const spec = /^\/spec-review\s+(\S+)$/.exec(prompt.trim());
  if (spec) return `spec:${specSlug(spec[1])}`;
  const m = /^\/code-review\b\s*(\d+)?/.exec(prompt.trim());
  return m ? (m[1] ?? 'local') : null;
};

export function parseFindings(input: unknown): Finding[] {
  const list = (input as { findings?: unknown })?.findings;
  if (!Array.isArray(list)) return [];
  return list
    .filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === 'object')
    .map(
      (f): Finding => ({
        file: String(f.file ?? ''),
        line: Number(f.line) || 1,
        summary: String(f.summary ?? f.short_summary ?? ''),
        ...(typeof f.failure_scenario === 'string' && { failure: f.failure_scenario }),
        ...(typeof f.category === 'string' && { category: f.category }),
        ...(typeof f.verdict === 'string' && { verdict: f.verdict }),
        ...((f.weight === 'serious' || f.weight === 'small') && { weight: f.weight }),
      }),
    )
    .filter((f) => f.file && f.summary);
}

const SERIOUS = /bug|correct|secur|crash|data|race|concurren|regress|leak/i;

// A review of Claude Code names no weight, only what kind of problem it is and whether it was confirmed.
const weightOf = (f: Finding) =>
  f.weight ?? ((f.category ? SERIOUS.test(f.category) : f.verdict === 'CONFIRMED') ? 'serious' : 'small');

// Serious ones first, else as the review ranked them.
export function ordered(findings: Finding[]): Finding[] {
  const all = findings.map((f) => ({ ...f, weight: weightOf(f) }));
  return [...all.filter((f) => f.weight === 'serious'), ...all.filter((f) => f.weight === 'small')];
}

const AROUND = 3;
const MAX_FILE = 2_000_000;
const MAX_LINE = 300;

async function codeOf(dir: string, f: Finding): Promise<Finding['code']> {
  const abs = path.resolve(dir, f.file);
  if (path.basename(abs).startsWith('.env') || !(await insideReal(dir, abs))) return undefined;
  if ((await stat(abs)).size > MAX_FILE) return undefined;
  const lines = (await readFile(abs, 'utf8')).split('\n');
  if (f.line > lines.length) return undefined;
  const from = Math.max(0, f.line - 1 - AROUND);
  return { start: from + 1, lines: lines.slice(from, f.line + AROUND).map((l) => l.slice(0, MAX_LINE)) };
}

// With the lines each is about. A finding in a pull request gets none: its files need not be the ones on this disk.
export async function withCode(dir: string, target: string, findings: Finding[]): Promise<Finding[]> {
  if (/^\d+$/.test(target)) return findings;
  return Promise.all(
    findings.map(async (f) => {
      const code = await codeOf(dir, f).catch(() => undefined);
      return code ? { ...f, code } : f;
    }),
  );
}

export async function saveFindings(
  repo: string,
  target: string,
  findings: Finding[],
  by?: Reviewer,
): Promise<ReviewFindings> {
  const all = await store.update((cur) => {
    const dismissed = cur[repo]?.[target]?.dismissed ?? [];
    const now: Kept = { at: Date.now(), findings, dismissed, ...(by && { by }) };
    return { ...cur, [repo]: { ...cur[repo], [target]: now } };
  });
  return view(repo, target, all[repo][target], by);
}

export async function getFindings(repo: string, target: string, by?: Reviewer): Promise<ReviewFindings | null> {
  const r = (await store.read())[repo]?.[target];
  return r ? view(repo, target, r, by) : null;
}

// The last review a chat did.
export async function findingsOf(repo: string, by: Reviewer): Promise<ReviewFindings | null> {
  const mine = Object.entries((await store.read())[repo] ?? {}).filter(([, r]) => isBy(r, by));
  const [last] = mine.sort(([, a], [, b]) => b.at - a.at);
  return last ? view(repo, last[0], last[1], by) : null;
}

async function change(repo: string, target: string, by: Reviewer | undefined, to: (r: Kept) => Partial<Kept>) {
  const all = await store.update((cur) => {
    const r = cur[repo]?.[target];
    return r ? { ...cur, [repo]: { ...cur[repo], [target]: { ...r, ...to(r) } } } : cur;
  });
  const r = all[repo]?.[target];
  return r ? view(repo, target, r, by) : null;
}

export const dismissFinding = (repo: string, target: string, key: string, by?: Reviewer) =>
  change(repo, target, by, (r) => ({ dismissed: [...new Set([...r.dismissed, key])] }));

export const restoreFinding = (repo: string, target: string, key: string, by?: Reviewer) =>
  change(repo, target, by, (r) => ({ dismissed: r.dismissed.filter((k) => k !== key) }));

export const fixingFindings = (repo: string, target: string, keys: string[], by?: Reviewer) =>
  change(repo, target, by, (r) => ({ fixing: [...new Set([...(r.fixing ?? []), ...keys])] }));

const isBy = (r: Kept, by: Reviewer) =>
  r.by !== undefined && (r.by.id === by.id || (by.sessionId !== null && r.by.sessionId === by.sessionId));

const view = (repo: string, target: string, r: Kept, by?: Reviewer): ReviewFindings => {
  const over = new Set([...r.dismissed, ...(r.fixing ?? [])]);
  const findings = ordered(r.findings.filter((f) => !over.has(findingKey(f))));
  const done = r.findings.length - findings.length;
  return { repo, target, at: r.at, findings, done, ...(by && isBy(r, by) && { chat: by.id }) };
};

// So that "Fix: a refund is not rounded." reads as one sentence. A name keeps its capital.
const inSentence = (s: string) =>
  s.replace(/^(An?|The|This|These|It|No|Some|When|If|Two|Both)\b/, (w) => w.toLowerCase());
const stopped = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

// What the chat is told when you press Fix it, or Fix all.
export function fixPrompt(findings: Finding[]): string {
  const [f] = findings;
  if (findings.length === 1)
    return `Fix: ${stopped(inSentence(f.summary))}\n\n${f.file}:${f.line}${f.failure ? `. ${f.failure}` : ''}`;
  const all = findings.map(
    (x, i) => `${i + 1}. ${x.file}:${x.line}: ${x.summary}${x.failure ? ` (${x.failure})` : ''}`,
  );
  const last = 'Fix each one, and skip any you find is not a real problem.';
  return [`Fix these ${findings.length} review findings:`, ...all, last].join('\n');
}
