import path from 'node:path';
import { inside } from '../../../../shared/util.js';
import type { ChatRun } from '../../../../shared/protocol.js';
import { listAll } from '../../agent/allChats.js';
import { helperWorktrees } from '../../agent/claude/sessions/bin.js';
import type { EngineBuild } from '../../session/build/engine/runner.js';
import { isOver } from '../../session/build/engine/view.js';
import { savedTrees, saveTree, type SavedTree } from '../../workspace/chatTree.js';
import { namedByMekk, type ChatWork } from '../../workspace/chatWork.js';
import { mainCheckout } from '../../workspace/git.js';
import { allBuilds } from '../engine.js';
import { live } from '../state.js';

// What a chat leaves: its sessions with those of its builds' tasks, its builds and its other runs.
export type Left = { ids: string[]; tasks: string[]; builds: EngineBuild[]; runs: ChatRun[] };

const HELPERS = `${path.sep}.claude${path.sep}worktrees${path.sep}`;

// The chats besides these that work in the folder: the sessions of saved ones, and '' for another reason to keep it.
async function othersIn(dir: string, { ids, tasks, builds }: Left, trees: Record<string, SavedTree>) {
  const mine = [...ids, ...tasks];
  const saved = await listAll();
  return [
    ...Object.entries(trees).flatMap(([id, t]) => (t.dir === dir && !mine.includes(id) ? [id] : [])),
    ...saved.flatMap((s) => (inside(s.cwd, dir) && !mine.includes(s.sessionId) ? [s.sessionId] : [])),
    ...[...live.values()].flatMap(({ chat }) => {
      const id = chat.state.session.sessionId ?? '';
      return !mine.includes(id) && [chat.cwd, chat.codeDir].some((d) => inside(d, dir)) ? [id] : [];
    }),
    ...allBuilds().flatMap((b) => (!builds.includes(b) && !isOver(b) && inside(b.cwd, dir) ? [''] : [])),
  ];
}

async function ownWork(left: Left) {
  const trees = await savedTrees();
  const own: ChatWork[] = [];
  const seen = new Set<string>();
  for (const { repo, dir, made = [], from } of left.ids.flatMap((id) => trees[id] ?? [])) {
    if (dir && seen.has(dir)) continue;
    if (dir) seen.add(dir);
    if (dir && (await othersIn(dir, left, trees)).length) continue;
    // Archive kept the branch that was open there, which can be yours. A renamed one of Mekk's is found by its mark.
    own.push({ repo, dir, made, branches: from && namedByMekk(from) ? [from] : [] });
  }
  return own;
}

// The worktrees and branches Mekk made for a chat, those of its helpers first: they can be inside its own. One that
// another chat works in too is not in it.
export async function workOf(left: Left): Promise<ChatWork[]> {
  const own = await ownWork(left);
  const dirs = own.flatMap((w) => w.dir ?? []);
  const helpers = (await Promise.all([...left.ids, ...left.tasks].map(helperWorktrees))).flat().flatMap((h) => {
    const [repo, rest] = h.path.split(HELPERS);
    return rest ? [{ repo, dir: h.path, branches: [h.branch], into: [repo, ...dirs] }] : [];
  });
  const tasks: ChatWork[] = [];
  for (const b of left.builds)
    for (const t of Object.values(b.trees ?? {}))
      tasks.push({ repo: await repoOf(b, own), dir: t.dir, branches: [t.branch], into: [b.cwd] });
  const jobs = left.runs.flatMap(({ repo, worktree, branch }) =>
    repo && worktree && branch ? [{ repo, dir: worktree, branches: [branch] }] : [],
  );
  return [...helpers, ...tasks, ...jobs, ...own];
}

// The build's folder can be gone already, and the chat's own worktree then tells the repo.
const repoOf = (b: EngineBuild, own: ChatWork[]) =>
  mainCheckout(b.cwd).catch(() => own.find((w) => w.dir && inside(b.cwd, w.dir))?.repo ?? own[0]?.repo ?? b.home);

// A worktree that another chat goes on in is that chat's from now on, so it goes with that one.
export async function handOver(left: Left) {
  const trees = await savedTrees();
  for (const { repo, dir } of left.ids.flatMap((id) => trees[id] ?? [])) {
    const next = dir && (await othersIn(dir, left, trees)).find(Boolean);
    if (dir && next && !trees[next]) await saveTree(next, { repo, dir, own: true });
  }
}
