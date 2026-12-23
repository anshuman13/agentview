import type { ChatRun, TaskCommit, TaskProof } from '../../../../../shared/protocol.js';
import { stripRound } from '../../../../../shared/workspace/edits.js';
import { boxes } from '../../../../../shared/build/specTasks.js';
import { commitsIn, headOf, since } from '../commits.js';
import { firstSentence } from '../runs.js';

// What each ticked task of a build has to show: the commits made while it was worked on, or why there are none.

const NAMED = /^\W*Task (\d+)\W*:\W*(.+)$/gim;
const proofOf = (commits: TaskCommit[], why: string): Omit<TaskProof, 'task'> =>
  commits.length ? { commits } : { commits: [], why: firstSentence(why) };

// The "Task 7: <commit or reason>" lines of a reply.
async function named(cwd: string, reply: string) {
  const out = new Map<number, Omit<TaskProof, 'task'>>();
  for (const [, n, text] of stripRound(reply).matchAll(NAMED))
    out.set(Number(n), proofOf(await commitsIn(cwd, text), text));
  return out;
}

export type Ticked = { n: number; text: string };

// The tasks ticked since the last brief that have no proof yet.
export function unproven(run: ChatRun, markdown: string): Ticked[] {
  const { work, proofs = [] } = run;
  if (!work?.head) return [];
  return boxes(markdown).filter(
    (t) => t.done && !work.known.includes(t.text) && !proofs.some((p) => p.task === t.text),
  );
}

// What the run notes when it sends a task. A task that goes again keeps the commit its first try started from, and so do
// ticks not looked at yet.
export async function startWork(cwd: string, run: ChatRun, markdown: string, task: string, again: boolean) {
  const proofs = run.proofs?.filter((p) => p.task !== task);
  const kept = again || unproven(run, markdown).length ? run.work : undefined;
  if (kept) return { proofs, work: { head: kept.head, known: kept.known } };
  const known = boxes(markdown).filter((t) => t.done && !proofs?.some((p) => p.task === t.text));
  const head = await headOf(cwd);
  // A run that began before this was saved starts at the parent of its first commit.
  const first = proofs?.find((p) => p.commits.length)?.commits[0].hash;
  const base = run.base ?? (first ? `${first}^` : head);
  return { proofs, work: { head, known: known.map((t) => t.text) }, ...(base && { base }) };
}

// A commit the reply names for one task is not also counted for another.
export async function prove(cwd: string, head: string, ticked: Ticked[], reply: string): Promise<TaskProof[]> {
  const byName = await named(cwd, reply);
  const taken = new Set([...byName.values()].flatMap((p) => p.commits.map((c) => c.hash)));
  const rest = (await since(cwd, head)).filter((c) => !taken.has(c.hash));
  return ticked.flatMap((t): TaskProof[] => {
    const own = byName.get(t.n);
    if (own) return [{ task: t.text, ...own }];
    return rest.length ? [{ task: t.text, commits: rest }] : [];
  });
}

// The answer to proofBrief for the tasks it has no line for: one task may be answered without its number.
export async function answered(cwd: string, left: Ticked[], reply: string): Promise<TaskProof[]> {
  const text = left.length === 1 ? stripRound(reply).trim() : '';
  const proof = proofOf(await commitsIn(cwd, text), text || 'No reason given');
  return left.map((t) => ({ task: t.text, ...proof }));
}
