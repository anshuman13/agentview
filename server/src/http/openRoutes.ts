import type { Deleted } from '../host/protocol.js';
import { chatTitle, errText, plural } from '../../../shared/util.js';
import type { ChatCron } from '../../../shared/chat/crons.js';
import { z } from 'zod';
import { readFile } from 'node:fs/promises';
import { mcpIconRoute } from '../integrations/mcpIcons.js';
import os from 'node:os';
import path from 'node:path';
import { openInChrome } from '../chrome/chrome.js';
import { isProvider, provider, providerOf, providerOptions, strategyOf } from '../agent/registry.js';
import { cancelSignIn, sendSignInCode, signInView, startSignIn } from '../agent/signIn.js';
import { mcpGroups, setMcpGroup } from '../agent/mcpGroups.js';
import {
  binnedIds,
  helperWorktrees,
  listBin,
  restoredAt,
  restoreSessions,
  withRestored,
} from '../agent/claude/sessions/bin.js';
import { archiveChats } from '../agent/archive.js';
import { mutesRoute } from '../agent/mutes.js';
import { pinsRoute } from '../agent/claude/sessions/pins.js';
import { resolvedRoute } from '../agent/claude/sessions/resolved.js';
import {
  binRows,
  EVERY_CHAT,
  hitChats,
  listAll,
  markMissing,
  renameChat,
  savedChat,
  searchAll,
} from '../agent/allChats.js';
import { readMarks, rowMark, seenRoute } from '../agent/claude/sessions/seen.js';
import { continuations, firstUserAfter, listSides, listSpawned, rowOf, spawnedOf } from '../agent/spawned.js';
import { boardInfo, listSpecs } from '../board/board.js';
import { cardImage, madeSketch, TASK_IMAGES, type SketchAsk } from '../board/sketch.js';
import { heldBody, hold, holdFile, type Held } from '../board/held.js';
import { bringIn, heldDesign, sharedDesigns, sharedFile, sharedPicture, sharedSketch } from '../board/share.js';
import { fileReply, sketchBody } from './designRoutes.js';
import { tokensByChat } from '../usage/store.js';
import { rootOf } from '../../../shared/chat/subChats.js';
import { groupOf, listLinks, roundOf } from '../agent/subChats.js';
import { pageBefore } from '../session/eventLog.js';
import { wholeOutput } from '../agent/steps.js';
import { readSummaries } from '../agent/summaryStore.js';
import { assistantRoute } from '../integrations/assistant.js';
import { linkTitleRoute } from '../integrations/linkTitle.js';
import { macLabel, otherMacs, peerMacs, peerPhone, validMacLabel } from './macs.js';
import { loginOf, readClaudeAccounts, readSetup } from './setup.js';
import { phoneSeen } from '../presence.js';
import { desktopApp, selfUpdate, tellPeers } from '../integrations/appUpdate/selfUpdate.js';
import { hideableIds } from '../../../shared/workspace/featureUse.js';
import {
  ACCOUNT_LABEL,
  type Account,
  type BuildCardState,
  type ChatRun,
  type SavedSession,
  type Continuation,
  type SpawnedBuild,
} from '../../../shared/protocol.js';
import { APPROVE } from '../../../shared/build/build.js';
import { specTasks } from '../../../shared/build/specTasks.js';
import { STOPPED_BY_YOU } from '../session/build/runs.js';
import { clearFeatureUse, featureUse, recordRoute } from '../featureUse.js';
import { expandHome, loadSettings, publicSettings, saveSettings } from '../settings.js';
import {
  createWorktree,
  isWorkspaceRepo,
  listRepos,
  listWorktrees,
  removeHelperWorktree,
  removeRunWorktree,
  removeWorktree,
} from '../workspace/worktrees.js';
import { deleteTrees } from '../workspace/chatTree.js';
import { listFolders } from '../workspace/files.js';
import { branchSlug, makeWorktree } from '../workspace/makeWorktree.js';
import { savePaste } from './body.js';
import { failed } from '../../../shared/node/json.js';
import { readBody, readBytes } from '../../../shared/node/http.js';
import { MAX_DESIGN_BYTES } from '../../../shared/build/design.js';
import { registerPush, removePush } from '../../../shared/node/ntfy.js';
import { entry, objectBody, type Ctx, type Entry, type Prefix, type RouteDeps } from './routeTypes.js';
import { exec } from '../../../shared/node/exec.js';
import { log } from '../log.js';
import { helperReport, usageKey, usageReport } from '../usage/report.js';

// The card and the sketch a request names, by their ids.
const sketchAsk = ({ searchParams: q }: URL): SketchAsk => ({
  card: q.get('card') ?? '',
  project: q.get('project'),
  slug: q.get('slug') ?? '',
  screen: q.get('screen') ?? '',
});

const DELETE_MS = 30 * 60_000;

const binBody = z.object({
  op: z.enum(['restore', 'unmerged', 'delete']),
  ids: z.array(z.string().min(1)).min(1).max(5000),
  unmerged: z.boolean().optional(),
});

// Nothing is deleted while a chat has unmerged work, until `unmerged` says that may go too. Without sessions, all archived.
async function removeForGood(d: RouteDeps, sessions: string[] | undefined, unmergedToo: boolean) {
  const { unmerged, failed: left } = await d.host.req<Deleted>(
    { op: 'delete', ...(sessions && { sessions }), unmerged: unmergedToo },
    DELETE_MS,
  );
  if (unmerged.length) {
    const error = `${plural(unmerged.length, 'chat')} ${unmerged.length === 1 ? 'has' : 'have'} work that is not merged`;
    return { status: 409, body: { error, unmerged } };
  }
  return left.length ? couldNot('delete', left) : { ok: true, purged: true };
}

function couldNot(what: string, left: Deleted['failed']) {
  const [first] = left;
  const more = left.length > 1 ? `, and ${left.length - 1} more` : '';
  const error = `Could not ${what} ${first.title || 'the chat'}${more}: ${first.why}`;
  return { status: 409, body: { error, failed: left } };
}

// Takes each chat back with the builds it started. One that fails stays archived and leaves the others alone.
async function restoreRows(d: RouteDeps, rows: string[], undo = false) {
  const left: Deleted['failed'] = [];
  for (const row of rows) {
    const ids = await rowOf(row);
    try {
      await restoreSessions(ids, undo);
      d.host.notify({ op: 'restored', sessions: ids });
    } catch (err) {
      const title = (await listBin()).find((b) => ids.includes(b.sessionId))?.title ?? '';
      left.push({ sessionId: row, title, why: errText(err) });
    }
  }
  return left;
}

// Archives a chat with its sub-chats and builds, or deletes it for good (purge).
async function removeRow(d: RouteDeps, { searchParams: q }: URL) {
  if (q.has('purge')) return removeForGood(d, [q.get('id') ?? ''], q.get('unmerged') === '1');
  // only: one build of a row, with its sub-chats, and not the chat that started it.
  const row = q.get('id') ?? '';
  const only = q.has('only');
  const ids = await (only ? groupOf(row) : rowOf(row));
  const chats = ids.map((id) => d.bySession(id)).filter((c) => c !== undefined);
  // Deleting one build never ends a build that is still running.
  if (only && d.runs().some((r) => r.kind === 'build' && r.state === 'running' && chats.includes(r.chatId)))
    return failed(409, 'This build is running. Stop it first.');
  await stopBuilds(d, ids);
  for (const chat of chats) await d.closeByUser(chat);
  for (const id of ids) for (const w of await helperWorktrees(id)) await removeHelperWorktree(w);
  const archived = await archiveChats(ids);
  void deleteTrees(ids).catch((err) => log('worktree', 'could not remove the worktree of a deleted chat', err));
  return { purged: !archived.length };
}

export function sessionRoutes(d: RouteDeps): Record<string, Entry<Ctx>> {
  // Pins and mutes are the same on every device, so a change goes to all of them.
  const kept = async <T>(method: string, done: Promise<T>) => {
    const res = await done;
    if (method !== 'GET') d.host.notify({ op: 'pins' });
    return res;
  };
  return {
    'ANY /api/runs': entry(() => d.runs()),
    // A host still on older code does not know the op and answers nothing.
    'GET /api/crons': entry(async () => (await d.host.req<ChatCron[] | undefined>({ op: 'crons' })) ?? []),
    'DELETE /api/sessions': entry(({ url }) => removeRow(d, url)),
    'POST /api/sessions/rename': entry(
      async ({ url, body }) => {
        const id = url.searchParams.get('id');
        const title = body.title?.trim() ?? '';
        if (!id || !title) return failed(400, 'id and title are required');
        if (!(await renameChat(id, title))) return failed(404, 'Session not found');
        d.host.notify({ op: 'rename', sessionId: id, title });
        return { ok: true };
      },
      z.object({ title: z.string().optional() }),
    ),
    'ANY /api/sessions/pins': entry(({ method, url }) => kept(method, pinsRoute(method, url.searchParams.get('id')))),
    'ANY /api/sessions/mutes': entry(({ method, url }) => kept(method, mutesRoute(method, url.searchParams.get('id')))),
    'ANY /api/questions/resolved': entry(({ method, url }) => resolvedRoute(method, url.searchParams.get('key'))),
    'ANY /api/sessions/seen': entry(async ({ method, url }) => {
      const id = url.searchParams.get('id');
      const row = id && (await groupOf(id))[0];
      const res = await seenRoute(method, row, url.searchParams.get('unread') === '1');
      if (method === 'POST' && row) d.host.notify({ op: 'seen', row });
      return res;
    }),
    'DELETE /api/sessions/bin': entry(({ url }) =>
      removeForGood(d, undefined, url.searchParams.get('unmerged') === '1'),
    ),
    // The chats a delete would ask about: this one, or all archived ones.
    'GET /api/sessions/unmerged': entry(({ url }) => {
      const id = url.searchParams.get('id');
      return d.host.req({ op: 'unmerged', ...(id !== null && { sessions: [id] }) }, DELETE_MS);
    }),
    // Several archived chats at once.
    'POST /api/sessions/bin': entry(async ({ body: { op, ids, unmerged } }) => {
      if (op === 'unmerged') return d.host.req({ op, sessions: ids }, DELETE_MS);
      if (op === 'delete') return removeForGood(d, ids, unmerged === true);
      const left = await restoreRows(d, ids);
      return left.length ? couldNot('restore', left) : { ok: true };
    }, binBody),
    'ANY /api/sessions/bin': entry(async () => binRows(await listBin(), await listLinks())),
    // undo=1: the Undo of an Archive.
    'POST /api/sessions/restore': entry(async ({ url: { searchParams: q } }) => {
      const [left] = await restoreRows(d, [q.get('id') ?? ''], q.get('undo') === '1');
      return left ? failed(409, left.why) : { ok: true };
    }),
    'ANY /api/sessions': entry(async () => {
      const [list, binned, summaries, links, spawned, sides, marks, restored] = await Promise.all([
        listAll(),
        binnedIds(),
        readSummaries(),
        listLinks(),
        listSpawned(),
        listSides(),
        readMarks(),
        restoredAt(),
      ]);
      const listed = new Set(list.map((s) => s.sessionId));
      const linked = (s: SavedSession): SavedSession => {
        const l = links[s.sessionId];
        const by = spawned[s.sessionId]?.parent;
        const row = rootOf(links, s.sessionId);
        return {
          ...s,
          // On the row only; a sub-chat whose first session is not listed is a row of its own.
          ...((row === s.sessionId || !listed.has(row)) && rowMark(marks, row)),
          ...(l && { parentId: l.parent, via: l.via, startedAt: l.at }),
          ...(by && { spawnedBy: by }),
          ...(sides[s.sessionId] && { sideOf: sides[s.sessionId].parent }),
        };
      };
      const summed = (s: SavedSession): SavedSession => {
        const text = summaries[s.sessionId]?.text;
        return text ? { ...s, summary: text } : s;
      };
      return markMissing(withRestored(list, restored))
        .filter((x) => !binned.has(x.sessionId))
        .map((x) => linked(summed(x)))
        .sort((a, b) => b.lastModified - a.lastModified);
    }),
    // The earlier sessions of a chat, oldest first: each one's first prompt, the build round it ran and the first commit it made.
    // With all=1 the newest session too, for a build's checklist.
    'ANY /api/chat/subchats': entry(async ({ url }) => {
      const ids = await groupOf(url.searchParams.get('session') ?? '');
      const [list, links] = await Promise.all([listAll(), listLinks()]);
      const byId = new Map(list.map((x) => [x.sessionId, x]));
      const members = ids.map((id) => ({ sessionId: id, startedAt: links[id]?.at ?? byId.get(id)?.createdAt ?? 0 }));
      const rounds = d
        .runs()
        .filter((r) => ids.includes(r.sessionId))
        .flatMap((r) => r.rounds)
        .sort((a, b) => a.at - b.at);
      return Promise.all(
        (url.searchParams.get('all') === '1' ? members : members.slice(0, -1)).map(async ({ sessionId, startedAt }) => {
          const saved = byId.get(sessionId);
          const round = roundOf(sessionId, members, rounds);
          const commit = await strategyOf(sessionId).transcripts.firstCommit(sessionId);
          return {
            sessionId,
            title: saved?.firstPrompt ?? saved?.title ?? '',
            startedAt,
            ...(round && { round }),
            ...(commit && { commit }),
          };
        }),
      );
    }),
    // The planning board's cards: the tokens of their linked chats (with sub-chats and builds) and their spec's boxes.
    'POST /api/board': entry(
      ({ body }) => boardInfo(body.cards, { groupOf, spawnedOf, tokensByChat }),
      z.object({
        cards: z
          .array(
            z.object({
              id: z.string(),
              chats: z.array(z.string()).max(100),
              repo: z.string().nullish(),
              spec: z.string().nullish(),
            }),
          )
          .max(1000),
      }),
    ),
    'GET /api/board/sketch': entry(
      async ({ url }) => (await sharedSketch(sketchAsk(url))) ?? failed(404, 'This task has no such sketch'),
    ),
    'POST /api/board/sketch': entry(async ({ body: { card, ...act } }) => {
      try {
        if (act.op !== 'draw') await bringIn({ card, slug: act.slug, screen: act.screen });
        const at = await d.host.req<{ slug: string; screen: string }>({ op: 'sketch', card, act });
        return (await madeSketch({ card, ...at })) ?? failed(404, 'This sketch is gone');
      } catch (err) {
        return failed(409, errText(err));
      }
    }, sketchBody),
    'GET /api/board/sketch/file': entry(async ({ url }) =>
      fileReply(await sharedFile(sketchAsk(url), url.searchParams.get('version'))),
    ),
    // For Link a sketch: the designs of the card's project, and the newest version of one as its small picture.
    'GET /api/board/designs': entry(
      async ({ url }) => (await sharedDesigns(sketchAsk(url))) ?? failed(404, 'This task is gone'),
    ),
    'GET /api/board/designs/file': entry(async ({ url }) => fileReply(await sharedPicture(sketchAsk(url)))),
    // Designs from the other Macs, kept on the one with the hub (board/share.ts).
    'GET /api/board/held': entry(
      async ({ url }) => (await heldDesign(sketchAsk(url))) ?? failed(404, 'This task has no such sketch'),
    ),
    'POST /api/board/held': entry(({ body }) => ({ wants: hold(body as unknown as Held) }), heldBody),
    'POST /api/board/held/file': entry(async ({ req, url: { searchParams: q } }) => {
      const at = { project: q.get('project') ?? '', slug: q.get('slug') ?? '', screen: q.get('screen') ?? '' };
      const data = await readBytes(req, MAX_DESIGN_BYTES, 'This version is over 1 MB');
      holdFile({ ...at, version: Number(q.get('version')) }, data);
      return { ok: true };
    }),
    'GET /api/board/image': entry(async ({ url }) => {
      const image = await cardImage(url.searchParams.get('card') ?? '', url.searchParams.get('path') ?? '');
      return image ? fileReply({ data: image.body, type: image.type }) : failed(404, 'This image is gone');
    }),
    // The upload of a chat, for an image in a task.
    'POST /api/board/image': entry(async ({ req, url }) => ({
      path: await savePaste(req, url.searchParams.get('name') ?? '', TASK_IMAGES, true),
    })),
    'GET /api/board/specs': entry(({ url }) => listSpecs(url.searchParams.get('cwd') ?? '')),
    // The builds a chat started, for the build card: each with its run state, ticked tasks of its spec and last round.
    'ANY /api/chat/spawned': entry(async ({ url }) => {
      const ids = await groupOf(url.searchParams.get('session') ?? '');
      const [spawned, list, binned, saved, links] = await Promise.all([
        listSpawned(),
        listAll(),
        binnedIds(),
        savedRuns(),
        listLinks(),
      ]);
      // Clients get only the last day's ended runs; an older build still needs its own to show Done.
      const runs = [...d.runs(), ...saved.filter((r) => !d.runs().some((x) => x.id === r.id))];
      const byId = new Map(list.map((x) => [x.sessionId, x]));
      const children = Object.entries(spawned)
        .filter(([child, l]) => ids.includes(l.parent) && !binned.has(child))
        .sort(([, a], [, b]) => a.at - b.at)
        .map(([child]) => child);
      const rows = await Promise.all(
        children.map(async (sessionId): Promise<SpawnedBuild | null> => {
          const members = await groupOf(sessionId);
          const run = runs.filter((r) => r.kind === 'build' && members.includes(r.sessionId)).at(-1);
          const spec = run?.spec ? path.resolve(run.cwd ?? '', run.spec) : undefined;
          const tasks = spec ? specTasks(await readFile(spec, 'utf8').catch(() => '')) : [];
          // The list holds only the newest chats, so an older build's chat is looked up by id.
          const s = byId.get(sessionId) ?? (await savedChat(sessionId).catch(() => null)) ?? undefined;
          const chatId = run && d.chats().has(run.chatId) ? run.chatId : undefined;
          // A build whose chat is gone and that is not running has nothing left to open or delete.
          if (!s && !chatId && (!run || run.state === 'done')) return null;
          const round = run?.rounds.at(-1)?.line;
          const live = chatId ? d.chats().get(chatId) : undefined;
          const provider = live?.provider ?? s?.provider;
          const lastActive = Math.max(live?.lastActive ?? 0, s?.lastModified ?? 0, run?.startedAt ?? 0);
          const chain = members.flatMap((id) => {
            const m = byId.get(id);
            return m && !binned.has(id) ? [{ sessionId: id, via: links[id]?.via, lastModified: m.lastModified }] : [];
          });
          const after = run?.state === 'done' ? (run.endedAt ?? null) : null;
          const conts = (
            await Promise.all(
              continuations(chain, after).map(async ({ sessionId: id, resumed }): Promise<Continuation | null> => {
                const m = byId.get(id);
                const text = resumed
                  ? firstUserAfter((await strategyOf(id).transcripts.read(id)) ?? [], after ?? 0)
                  : (m?.firstPrompt ?? m?.title);
                return m && text ? { sessionId: id, title: chatTitle(text), lastActive: m.lastModified } : null;
              }),
            )
          ).filter((c): c is Continuation => c !== null);
          return {
            ...(chatId && { chatId }),
            ...(run && { runId: run.id }),
            sessionId,
            title: s?.title || run?.title || '',
            state: buildCardState(run),
            done: tasks.filter((t) => t.done).length,
            total: tasks.length,
            ...(round && { round }),
            ...(run?.needsYou && run.why && { why: run.why }),
            ...(spec && { spec }),
            ...(provider && { provider }),
            ...(live?.model && { model: live.model }),
            ...(lastActive && { lastActive }),
            ...(conts.length > 0 && { continuations: conts }),
          };
        }),
      );
      return rows.filter((r): r is SpawnedBuild => r !== null);
    }),
    // A saved sub-chat's events, read-only and paged like /api/chat/events, without starting the agent.
    'ANY /api/chat/subchat-events': entry(async ({ url }) => {
      const id = url.searchParams.get('session') ?? '';
      const events = id ? await strategyOf(id).transcripts.read(id) : null;
      if (!events) return failed(404, 'That chat has no saved transcript');
      const limit = parseInt(url.searchParams.get('limit') ?? '', 10);
      try {
        return pageBefore(events, url.searchParams.get('before') ?? '', Number.isNaN(limit) ? undefined : limit);
      } catch (err) {
        return failed(404, errText(err));
      }
    }),
    // The whole output of a step: `chat` is an open chat or a saved one's session. text is null when it is gone.
    'ANY /api/chat/output': entry(async ({ url }) => {
      const chat = url.searchParams.get('chat') ?? '';
      const step = url.searchParams.get('id') ?? '';
      const session = d.chats().get(chat)?.sessionId ?? chat;
      // A step from before a /clear is in the transcript of an earlier session.
      for (const id of session && step ? new Set([session, ...(await groupOf(session))]) : []) {
        const text = await strategyOf(id).transcripts.output(id, step);
        if (text !== null) return { text: wholeOutput(text) };
      }
      return { text: null };
    }),
    'ANY /api/sessions/search': entry(async ({ url }) => {
      const words = (url.searchParams.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const [hits, list, bin, links] = await Promise.all([
        searchAll(words, EVERY_CHAT),
        listAll(),
        listBin(),
        listLinks(),
      ]);
      return hitChats(hits, list, bin, links);
    }),
  };
}

// The builds on the engine of chats that are deleted.
async function stopBuilds(d: RouteDeps, sessions: string[]) {
  const mine = (r: ChatRun) => sessions.includes(r.sessionId) || sessions.some((id) => d.bySession(id) === r.chatId);
  for (const r of d.runs())
    if (r.engine && r.state !== 'done' && mine(r)) await d.host.req({ op: 'build_stop', run: r.id });
}

// The state a build card shows for a build chat's run; no run reads as a spec still being written.
const jobBody = z.object({
  jobId: z.string().optional(),
  title: z.string().optional(),
  repo: z.string().optional(),
  prompt: z.string().optional(),
  account: z.string().nullish(),
  provider: z.string().nullish(),
});

const RUNS_FILE = path.join(os.homedir(), '.mekk', 'runs.json');
const savedRuns = async (): Promise<ChatRun[]> => {
  const saved = JSON.parse(await readFile(RUNS_FILE, 'utf8').catch(() => '[]')) as unknown;
  return Array.isArray(saved)
    ? saved.filter((r): r is ChatRun => typeof r?.id === 'string' && Array.isArray(r.rounds))
    : [];
};

export function buildCardState(run: ChatRun | undefined): BuildCardState {
  if (!run) return 'spec';
  if (run.state === 'done') return run.why === STOPPED_BY_YOU ? 'stopped' : 'done';
  if (run.why === APPROVE) return 'approval';
  if (run.needsYou) return 'needs';
  if (run.state === 'paused') return 'paused';
  return run.phase === 'spec' ? 'spec' : 'running';
}

export function workspaceRoutes(d: RouteDeps): Record<string, Entry<Ctx>> {
  // Open chats and open job runs, whose worktree a review still needs, are in use.
  // Jobs whose worktree is being made, so a second start in that time is refused.
  const starting = new Set<string>();
  const liveCwds = () => [
    ...[...d.chats().values()].flatMap((c) => (c.workDir ? [c.cwd, c.workDir] : [c.cwd])),
    ...d.runs().flatMap((r) => (r.kind === 'job' && r.state !== 'done' && r.worktree ? [r.worktree] : [])),
  ];

  return {
    'DELETE /api/worktrees': entry(async ({ url }) => {
      await removeWorktree(url.searchParams.get('id') ?? '', liveCwds());
      return { ok: true };
    }),
    'POST /api/worktrees': entry(
      async ({ body }) => ({ cwd: await createWorktree(body.repo ?? '', (body.branch ?? '').trim()) }),
      z.object({ repo: z.string().optional(), branch: z.string().optional() }),
    ),
    'POST /api/jobs/start': entry(async ({ req, body }) => {
      const { jobId = '', title = '', repo = '', prompt = '' } = body;
      if (!jobId || !prompt.trim()) return failed(400, 'jobId and prompt are required');
      const account = body.account ?? undefined;
      if (account !== undefined && !Object.hasOwn(ACCOUNT_LABEL, account)) return failed(400, 'Unknown account');
      if (
        account !== undefined &&
        !provider('claude')
          .accounts()
          .includes(account as Account)
      )
        return failed(400, 'Account not logged in');
      const jobProvider = body.provider ?? undefined;
      if (jobProvider !== undefined && !isProvider(jobProvider)) return failed(400, 'Unknown provider');
      if (!isWorkspaceRepo(repo)) return failed(400, 'Not a workspace repo');
      if (d.runs().some((r) => r.kind === 'job' && r.jobId === jobId && r.state !== 'done'))
        return failed(409, 'The last run is still open');
      const branch = `jobs/${branchSlug(title)}`;
      if (starting.has(jobId)) return failed(409, 'The job is starting');
      starting.add(jobId);
      try {
        const { dir, paseo } = await makeWorktree(repo, branch);
        // No chat took the worktree, so it goes. The hub gives up after 2 minutes and records the run as failed.
        const drop = () =>
          removeRunWorktree({ repo, worktree: dir, branch, paseo }).catch((err) =>
            log('jobs', 'worktree cleanup failed', err),
          );
        if (req.signal.aborted) {
          await drop();
          return failed(499, 'The caller gave up');
        }
        const chatId = await d.host
          .req<string>({
            op: 'job',
            cwd: dir,
            title,
            prompt,
            jobId,
            branch,
            repo,
            paseo,
            ...(account && { account: account as Account }),
            ...(jobProvider && { provider: jobProvider }),
          })
          .catch(async (err) => {
            await drop();
            throw err;
          });
        return { chatId, branch };
      } finally {
        starting.delete(jobId);
      }
    }, jobBody),
    'POST /api/paste': entry(async ({ req, url }) => ({
      path: await savePaste(req, url.searchParams.get('name') ?? ''),
    })),
    'POST /api/open': entry(
      ({ body }) => {
        const target = body.url ?? '';
        if (!/^https?:\/\//.test(target)) return failed(400, 'Only http(s) links open');
        if (body.browser === 'firefox' && process.platform === 'darwin')
          exec('open', ['-a', 'Firefox', target]).catch((err) => console.error('open in firefox:', err.message));
        else openInChrome(target);
        return { ok: true };
      },
      z.object({ url: z.string().optional(), browser: z.string().optional() }),
    ),
    'ANY /api/worktrees': entry(() => listWorktrees(liveCwds())),
    'ANY /api/repos': entry(() => listRepos()),
    'GET /api/folders': entry(({ url }) => listFolders(url.searchParams.get('path') ?? '')),
    'GET /api/new-chat': entry(({ url }) =>
      d.host.req({ op: 'new_info', cwd: expandHome(url.searchParams.get('cwd') ?? '') }),
    ),
  };
}

const connectorProvider = (url: URL) => {
  const chat = url.searchParams.get('chat');
  return chat ? providerOf(chat) : url.searchParams.get('provider');
};

export function systemRoutes(d: RouteDeps): Record<string, Entry<Ctx>> {
  return {
    // The menu bar watchdog's probe: answers without touching the host or the disk.
    'GET /api/health': entry(() => ({ ok: true })),
    'GET /api/setup': entry(() => readSetup(() => peerPhone(String(d.PORT)))),
    'GET /api/setup/accounts': entry(() => readClaudeAccounts()),
    'GET /api/signin': entry(({ url }) => signInView(url.searchParams.get('id') ?? '') ?? failed(404, 'No sign-in')),
    'POST /api/signin': entry(
      async ({ body }) => {
        const login = await loginOf(body.id);
        return login ? startSignIn(login) : failed(404, 'No such sign-in');
      },
      z.object({ id: z.string() }),
    ),
    'POST /api/signin/code': entry(
      async ({ body }) =>
        (await sendSignInCode(body.id, body.code)) ?? failed(409, 'This sign-in is over, start again'),
      z.object({
        id: z.string(),
        code: z
          .string()
          .trim()
          .regex(/^\S{1,4096}$/),
      }),
    ),
    'DELETE /api/signin': entry(({ url }) => {
      cancelSignIn(url.searchParams.get('id') ?? '');
      return { ok: true };
    }),
    'ANY /api/link-title': entry(({ url }) => linkTitleRoute(url)),
    'ANY /api/mcp/icon': entry(({ url }) => mcpIconRoute(url)),
    // The chat's (or provider's) ConnectorGroup[]; Claude when neither is given.
    'GET /api/mcp/connectors': entry(async ({ url }) => {
      const refresh = url.searchParams.has('refresh');
      const p = connectorProvider(url) ?? 'claude';
      if (!isProvider(p)) return failed(400, 'provider must be claude, openrouter or codex');
      return (await provider(p).connectors?.list(refresh)) ?? [];
    }),
    'POST /api/mcp/connectors': entry(
      async ({ url, body }) => {
        const p = connectorProvider(url) ?? 'claude';
        if (!isProvider(p)) return failed(400, 'provider must be claude, openrouter or codex');
        const { id = '', enabled } = body;
        if (!id || enabled === undefined) return failed(400, 'id and enabled are required');
        const c = provider(p).connectors;
        return { ok: c ? await c.toggle(id, enabled) : false };
      },
      z.object({ id: z.string().optional(), enabled: z.boolean().optional() }),
    ),
    'POST /api/mcp/groups': entry(
      async ({ body }) => {
        const service = (body.service ?? '').trim();
        if (!service) return failed(400, 'service is required');
        return setMcpGroup(service, body.group ?? '');
      },
      z.object({ service: z.string().optional(), group: z.string().optional() }),
    ),
    'ANY /api/mcp/groups': entry(() => mcpGroups()),
    'POST /api/settings': entry(
      async ({ body }) => {
        const { defaultProvider, featureUse, hiddenFeatures, macLabel } = body;
        if ([defaultProvider, featureUse, hiddenFeatures, macLabel].every((v) => v === undefined))
          return failed(400, 'defaultProvider, featureUse, hiddenFeatures or macLabel is required');
        if (defaultProvider !== undefined && !isProvider(defaultProvider))
          return failed(400, 'defaultProvider is not a provider');
        if (featureUse !== undefined && typeof featureUse !== 'boolean')
          return failed(400, 'featureUse is not a boolean');
        if (
          hiddenFeatures !== undefined &&
          !(Array.isArray(hiddenFeatures) && hiddenFeatures.every((id) => typeof id === 'string'))
        )
          return failed(400, 'hiddenFeatures is not a list of strings');
        if (macLabel !== undefined && !validMacLabel(macLabel))
          return failed(400, 'macLabel must be text of at most 64 characters with no line breaks');
        await saveSettings({
          ...loadSettings(),
          ...(defaultProvider !== undefined && { defaultProvider }),
          ...(featureUse !== undefined && { featureUse }),
          ...(hiddenFeatures !== undefined && { hiddenFeatures: hideableIds(hiddenFeatures) }),
          ...(macLabel !== undefined && { macLabel: macLabel.trim() }),
        });
        if (featureUse === false) await clearFeatureUse();
        return { ...publicSettings(), providers: await providerOptions() };
      },
      z.object({
        defaultProvider: z.unknown().optional(),
        featureUse: z.unknown().optional(),
        hiddenFeatures: z.unknown().optional(),
        macLabel: z.unknown().optional(),
      }),
    ),
    'POST /api/feature-use': entry(
      ({ body }) => recordRoute(body.id, body.client),
      z.object({ id: z.unknown(), client: z.unknown() }),
    ),
    'ANY /api/feature-use': entry(async () => ({ on: loadSettings().featureUse, ...(await featureUse()) })),
    'ANY /api/settings': entry(async () => ({ ...publicSettings(), providers: await providerOptions() })),
    'GET /api/openrouter/native': entry(({ url }) =>
      provider('openrouter').settings?.view(url.searchParams.get('refresh') === '1'),
    ),
    'POST /api/openrouter/native': entry(async ({ body }) => {
      try {
        return await provider('openrouter').settings?.save(body);
      } catch {
        return failed(400, 'Cannot save OpenRouter settings');
      }
    }, z
      .object({ key: z.unknown().optional(), favorites: z.unknown().optional(), selection: z.unknown().optional() })
      .strict()),
    'POST /api/openrouter': entry(
      // biome-ignore lint/style/noNonNullAssertion: the OpenRouter provider always has settings
      ({ body }) => provider('openrouter', 'claude-sdk').settings!.save(body),
      z.object({
        key: z.unknown().optional(),
        default: z.unknown().optional(),
        models: z.unknown().optional(),
      }),
    ),
    // biome-ignore lint/style/noNonNullAssertion: the OpenRouter provider always has settings
    'ANY /api/openrouter': entry(() => provider('openrouter', 'claude-sdk').settings!.view()),
    'GET /api/usage': entry(({ url }) => {
      const days = Number(url.searchParams.get('days') ?? 30);
      if (!Number.isInteger(days) || days < 1 || days > 366)
        return failed(400, 'days must be a whole number from 1 to 366');
      return usageReport(days);
    }),
    'GET /api/helpers': entry(({ url }) => {
      const agents = Number(url.searchParams.get('agents') ?? 1);
      if (!Number.isInteger(agents) || agents < 1 || agents > 20)
        return failed(400, 'agents must be a whole number from 1 to 20');
      const chat = url.searchParams.get('chat') || undefined;
      const p = url.searchParams.get('provider') || undefined;
      if (p !== undefined && !isProvider(p)) return failed(400, 'provider must be claude, openrouter or codex');
      return chat || p ? helperReport(agents, usageKey({ chat, provider: p })) : helperReport(agents);
    }),
    'POST /api/restart': entry(({ url }) => {
      const q = url.searchParams;
      const minutes = q.has('timeout') ? Number(q.get('timeout')) : undefined;
      if (minutes !== undefined && (!Number.isInteger(minutes) || minutes < 1 || minutes > 120))
        return failed(400, 'timeout must be a whole number of minutes from 1 to 120');
      const now = q.has('force') || q.has('now');
      return d.restart(now, now || q.has('full'), minutes && minutes * 60_000);
    }),
    // The update signal: this Mac updates in the background, and with ?all=1 it passes the signal to the other Macs.
    // With ?app=1 the desktop window app asks for its rebuild.
    'POST /api/update': entry(async ({ url }) => {
      if (url.searchParams.has('app')) return { app: await desktopApp.request() };
      void selfUpdate(() => d.restart(false, false));
      return {
        ok: true,
        ...(url.searchParams.has('all') && { peers: await tellPeers(await peerMacs(String(d.PORT))) }),
      };
    }),
    'GET /api/update': entry(async () => ({ app: await desktopApp.state(), built: desktopApp.built() })),
    'GET /api/restart': entry(() => d.host.req({ op: 'restart_status' })),
    'DELETE /api/restart': entry(() => d.host.req({ op: 'restart_cancel' })),
    // The phone app asks these two on start and resume; ?peer=1 is another Mac asking for this Mac's own build.
    'GET /api/apk/version': entry(({ url }) => d.apk.version(url.searchParams.has('peer'))),
    'ANY /api/app.apk': entry(async ({ url }) => {
      const found = await d.apk.file(url.searchParams.has('peer'));
      if (!('file' in found)) return failed(found.status, found.error);
      const file = Bun.file(found.file);
      return new Response(file, {
        headers: {
          'content-type': 'application/vnd.android.package-archive',
          'content-length': String(file.size),
          'content-disposition': 'attachment; filename="Mekk.apk"',
        },
      });
    }),
    'POST /api/apk/built': entry(() => {
      d.apk.peerBuilt();
      return { ok: true };
    }),
    'POST /api/push': entry(({ body, url }) => registerPush(body, url.origin), objectBody),
    'POST /api/push/remove': entry(({ body }) => removePush(body), objectBody),
    'ANY /api/connect': entry(async ({ req, ip, url }) => {
      const port =
        [url.searchParams.get('port'), req.headers.get('host')?.match(/:(\d+)$/)?.[1]].find(
          (p) => p && /^\d{1,5}$/.test(p),
        ) ?? String(d.PORT);
      const ips = Object.values(d.networkInterfaces())
        .flat()
        .flatMap((a) => (a && a.family === 'IPv4' && !a.internal && d.allowedPeer(a.address) ? [a.address] : []));
      const running = [...d.chats().values()].filter((c) => c.running).length;
      const peer = url.searchParams.has('peer');
      const { macs, problem } = peer ? { macs: [] } : await otherMacs(port, ip);
      return {
        hostname: macLabel(),
        urls: ips.map((ip) => `http://${ip}:${port}`),
        running,
        macs,
        netbird: problem,
        // Another Mac asks, so its setup list knows the phone connects here.
        ...(peer && { phone: phoneSeen() }),
      };
    }),
  };
}

export const openPrefixes: Prefix<Ctx>[] = [
  {
    prefix: '/api/assistant/',
    run: ({ method, url, req }) => assistantRoute(method, url, () => readBody(req, 5_000_000)),
  },
];
