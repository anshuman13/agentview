import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { BIN_MS, type BinnedSession } from '../../../../shared/protocol.js';
import { errText } from '../../../../shared/util.js';
import { archiveChats } from '../../agent/archive.js';
import { savedChat, searchAll, transcriptStores } from '../../agent/allChats.js';
import {
  binEntries,
  binnedIds,
  dropFromBin,
  forgetRestored,
  isPacked,
  listBin,
  noteInBin,
  packedText,
} from '../../agent/claude/sessions/bin.js';
import { unpin } from '../../agent/claude/sessions/pins.js';
import { forgetMarks } from '../../agent/claude/sessions/seen.js';
import { unmute } from '../../agent/mutes.js';
import { forgetProviders } from '../../agent/registry.js';
import { forgetSpawned, startedBy } from '../../agent/spawned.js';
import { forgetLinks, groupOf } from '../../agent/subChats.js';
import { forgetSummaries } from '../../agent/summaryStore.js';
import { forgetTaskSessions, taskSessions } from '../../agent/taskSessions.js';
import { log } from '../../log.js';
import { everyTask } from '../../session/build/engine/draft.js';
import { isOver } from '../../session/build/engine/view.js';
import { STOPPED_BY_YOU } from '../../session/build/runs.js';
import { reviewStore } from '../../session/build/reviewStore.js';
import { backStore } from '../../session/backStore.js';
import { undone } from '../../workspace/kept/undone.js';
import { laterStore } from '../../session/later.js';
import { forgetModes } from '../../session/mode.js';
import { forgetStops } from '../../session/stops.js';
import { forgetTrees } from '../../workspace/chatTree.js';
import { isUnmerged, removeWork } from '../../workspace/chatWork.js';
import { PASTES } from '../../workspace/pastes.js';
import { closeByUser } from '../chats.js';
import { allBuilds, forgetBuild, runnerOf } from '../engine.js';
import { runs } from '../listing.js';
import { night } from '../night/night.js';
import type { ChatName, Deleted } from '../protocol.js';
import { forgetSaved } from '../restore/persist.js';
import { live, viewers } from '../state.js';
import { handOver, workOf, type Left } from './work.js';

// Deletes chats for good, of any provider, with everything Mekk keeps for them. docs/features/delete.md lists it all.

// One at a time, so a delete of yours and the clean-up never work on the same chat.
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>) {
  const next = last.then(work);
  last = next.catch(() => undefined);
  return next;
}

async function leftOf(ids: string[]): Promise<Left> {
  const mine = runs.list().filter((r) => ids.includes(r.sessionId));
  const builds = allBuilds().filter((b) => ids.includes(b.chat) || mine.some((r) => r.id === b.id));
  const tried = builds.flatMap((b) => everyTask(b.build).flatMap((t) => t.tries.flatMap((x) => x.session ?? [])));
  const noted = Object.entries(await taskSessions()).flatMap(([id, t]) =>
    builds.some((b) => b.id === t.build) ? [id] : [],
  );
  return { ids, tasks: [...new Set([...tried, ...noted])], builds, runs: mine };
}

// Its sessions, with the builds and side chats it started that are archived too. One in use stays.
async function withStarted(id: string, archived: Set<string>) {
  const ids = await groupOf(id);
  for (let from = 0; from < ids.length; ) {
    const next = (await startedBy(ids.slice(from))).filter((c) => archived.has(c) && !ids.includes(c));
    from = ids.length;
    for (const c of next) ids.push(...(await groupOf(c)).filter((m) => !ids.includes(m)));
  }
  return ids;
}

// Each chat once, as its sessions. Without `asked`, every archived one.
async function chatsOf(asked?: string[]) {
  const archived = await binnedIds();
  const chats: string[][] = [];
  for (const id of asked ?? archived) {
    if (!/^[\w-]+$/.test(id)) throw new Error('Not a chat');
    if (!chats.some((c) => c.includes(id))) chats.push(await withStarted(id, archived));
  }
  // One can be in the row of a later one.
  return chats.filter((c, i) => !chats.some((o, j) => j > i && o.includes(c[0])));
}

const hasUnmerged = async (left: Left) => (await Promise.all((await workOf(left)).map(isUnmerged))).includes(true);

async function nameOf(ids: string[]): Promise<ChatName> {
  const [sessionId] = ids;
  const entry = (await listBin()).find((b) => ids.includes(b.sessionId));
  return { sessionId, title: entry?.title ?? (await savedChat(sessionId).catch(() => null))?.title ?? '' };
}

export async function unmergedOf(asked?: string[]) {
  const found: ChatName[] = [];
  for (const ids of await chatsOf(asked)) if (await hasUnmerged(await leftOf(ids))) found.push(await nameOf(ids));
  return found;
}

const PASTE = /\.mekk\/pastes\/([\w.-]+)/g;

// The files you attached, but not one that another chat names, such as a copy of this chat.
async function removePastes(ids: string[]) {
  const files = ids.flatMap((id) => transcriptStores().flatMap((t) => t.path(id) ?? []));
  const read = files.map((f) => readFile(f, 'utf8').catch(() => ''));
  // A packed chat that was never opened has no other copy.
  const texts = await Promise.all([...read, ...ids.map(packedText)]);
  const names = new Set(texts.flatMap((t) => [...t.matchAll(PASTE)].map((m) => m[1])));
  for (const name of names) {
    const file = path.join(PASTES, name);
    if (!(await Bun.file(file).exists())) continue;
    if (!(await searchAll([name])).some((h) => !ids.includes(h.sessionId))) await rm(file, { force: true });
  }
}

async function stopAll({ ids, builds, runs: mine }: Left) {
  for (const b of builds) {
    if (isOver(b)) continue;
    runnerOf(b.id)?.send({ kind: 'stop' });
    if (!isOver(b)) throw new Error('Its build could not be stopped');
  }
  for (const r of mine) if (!r.engine) runs.end(r.id, STOPPED_BY_YOU);
  for (const { chat } of [...live.values()])
    if (ids.includes(chat.state.session.sessionId ?? '')) await closeByUser(chat);
}

// Every step can be done again, so after one that failed the next try goes on.
async function removeChat(left: Left) {
  const { ids, tasks, builds } = left;
  const all = [...ids, ...tasks];
  await stopAll(left);
  for (const w of await workOf(left)) await removeWork(w);
  await handOver(left);
  await removePastes(ids);
  // From here on it can't come back.
  await noteInBin(ids, { half: true });
  for (const store of transcriptStores()) for (const id of all) await store.remove(id);
  const gone = [...builds.map((b) => b.id), ...left.runs.map((r) => r.id)];
  for (const b of builds) forgetBuild(b.id);
  runs.drop(gone);
  night.forget(gone);
  laterStore.forget(all);
  reviewStore.forget(all);
  backStore.forget(all);
  undone.forget(all);
  forgetModes(all);
  forgetStops(all);
  forgetProviders(all);
  await forgetSaved(ids);
  await Promise.all([
    unpin(...ids),
    unmute(...ids),
    forgetMarks(ids),
    forgetSummaries(ids),
    forgetTrees(ids),
    forgetSpawned(ids),
    forgetTaskSessions(tasks),
    forgetRestored(ids),
  ]);
  await forgetLinks(ids);
  await dropFromBin(ids);
}

// Why it failed, undefined when all of it is gone.
async function remove(ids: string[], known: BinnedSession[]) {
  try {
    await removeChat(await leftOf(ids));
  } catch (err) {
    const why = errText(err).split('\n')[0];
    log('delete', `could not delete chat ${ids[0]}`, err);
    await noteInBin(ids, { failed: why }, known);
    return why;
  }
}

// Deletes nothing when a chat has unmerged work, unless you said that may go too.
export const deleteChats = (asked?: string[], unmergedToo = false) =>
  inTurn(async (): Promise<Deleted> => {
    const unmerged = unmergedToo ? [] : await unmergedOf(asked);
    if (unmerged.length) return { unmerged, failed: [] };
    const failed: Deleted['failed'] = [];
    for (const ids of await chatsOf(asked)) {
      const archived = await binnedIds();
      // So it shows in Archived, with the reason, when a part of it can't be removed.
      await archiveChats(ids.filter((id) => !archived.has(id)));
      const known = (await listBin()).filter((b) => ids.includes(b.sessionId));
      const why = await remove(ids, known);
      if (why) failed.push({ sessionId: ids[0], title: known[0]?.title ?? '', why });
    }
    return { unmerged: [], failed };
  });

const openChat = (ids: string[]) =>
  [...live.values()].some(({ chat }) => {
    const { sessionId, running } = chat.state.session;
    return ids.includes(sessionId ?? '') && (running || chat.state.pending.length > 0 || viewers(chat) > 0);
  });

const inUse = ({ ids, builds, runs: mine }: Left) =>
  builds.some((b) => !isOver(b)) || mine.some((r) => r.state !== 'done') || openChat(ids);

// Whether all its sessions were archived for a week, and none was packed.
async function allOld(ids: string[], old: BinnedSession[]) {
  const archived = await binnedIds();
  const olds = new Set(old.map((b) => b.sessionId));
  for (const id of ids) {
    if (isPacked(id)) return false;
    // One without messages is only a link.
    if (!olds.has(id) && (archived.has(id) || (await savedChat(id).catch(() => null)))) return false;
  }
  return true;
}

async function removeOld(id: string, old: BinnedSession[]) {
  const ids = await groupOf(id);
  const left = await leftOf(ids);
  if (!(await allOld(ids, old)) || inUse(left)) return;
  if (await hasUnmerged(left)) await noteInBin(ids, { unmerged: true });
  // You can have taken it back in the meantime.
  else if ((await binEntries()).some((b) => b.sessionId === id)) await remove(ids, old);
}

// Deletes the chats that were archived for a week. Those packed before 25 December 2026 stay until you delete them, and
// so does one that is in use or has unmerged work.
export const deleteOld = (now = Date.now()) =>
  inTurn(async () => {
    const [entries, hidden] = await Promise.all([binEntries(), taskSessions()]);
    // The session of a build's task goes with its build.
    await dropFromBin(entries.flatMap((b) => (hidden[b.sessionId] ? [b.sessionId] : [])));
    const old = entries.filter((b) => !hidden[b.sessionId] && now - b.deletedAt >= BIN_MS);
    for (const id of await rootsOf(old.map((b) => b.sessionId))) await removeOld(id, old);
  });

// One session of each chat.
async function rootsOf(ids: string[]) {
  const roots: string[] = [];
  for (const id of ids) if (!(await groupOf(id)).some((m) => roots.includes(m))) roots.push(id);
  return roots;
}
