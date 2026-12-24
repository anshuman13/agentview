import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { CardSketch, LinkableSketch } from '../../../shared/board/sketch.js';
import { designDir, versionFile } from '../../../shared/build/design.js';
import { errText } from '../../../shared/util.js';
import { hubRows, hubServer } from '../integrations/assistant.js';
import { log } from '../log.js';
import {
  designFile,
  designSlugs,
  readState,
  readVersion,
  type SavedDesign,
} from '../session/build/design/designFiles.js';
import { onDisk } from '../workspace/mekk.js';
import { heldRoot, hold, holdFile, type Held, type Wanted } from './held.js';
import {
  cardSketch,
  designAt,
  designFileOf,
  linkableSketches,
  projectRepos,
  sketchFile,
  type SketchAsk,
} from './sketch.js';

// The designs of every Mac are on the Mac with the hub, beside the tasks that link them. The other Macs send theirs
// there and read what they lack from there, so a task shows its sketch wherever you open it.

// A call to the server of the Mac with the hub. Null on that Mac itself.
export type Ask = (route: string, init?: RequestInit) => Promise<Response>;

const READ_MS = 5_000;
const SEND_MS = 30_000;
const EVERY_MS = 30_000;

export function askHub(base = hubServer()): Ask | null {
  if (!base) return null;
  return (route, init) =>
    fetch(`${base}/api/board/${route}`, { signal: AbortSignal.timeout(init ? SEND_MS : READ_MS), ...init });
}

const query = ({ card, project, slug, screen }: SketchAsk) =>
  new URLSearchParams({ card, ...(project && { project }), slug, screen }).toString();

// What the other Mac says, null when it has none or does not answer.
async function read<T>(ask: Ask | null, route: string): Promise<T | null> {
  const got = await ask?.(route).catch(() => null);
  return got?.ok ? ((await got.json().catch(() => null)) as T | null) : null;
}

const newest = (s: CardSketch | null) => s?.versions.at(-1)?.version ?? 0;

// The one with the newest version. What is drawn here is known only here.
export async function sharedSketch(ask: SketchAsk, hub = askHub()) {
  const mine = await cardSketch(ask);
  if (mine?.drawing) return mine;
  const theirs = await read<CardSketch>(hub, `sketch?${query(ask)}`);
  return theirs?.drawing || newest(theirs) > newest(mine) ? theirs : mine;
}

export async function sharedFile(ask: SketchAsk, version: string | null, hub = askHub()) {
  const mine = await sketchFile(ask, version);
  return 'data' in mine ? mine : ((await fileFrom(hub, 'sketch/file', ask, version)) ?? mine);
}

export async function sharedDesigns(ask: SketchAsk, hub = askHub()): Promise<LinkableSketch[] | null> {
  const [mine, theirs] = await Promise.all([
    linkableSketches(ask),
    read<LinkableSketch[]>(hub, `designs?${query(ask)}`),
  ]);
  if (!mine || !theirs) return mine ?? theirs;
  const all = new Map(mine.map((s) => [`${s.slug}/${s.screen}`, s]));
  for (const s of theirs) {
    const own = all.get(`${s.slug}/${s.screen}`);
    if (!own || own.version < s.version) all.set(`${s.slug}/${s.screen}`, s);
  }
  return [...all.values()].sort((a, b) => b.at - a.at);
}

export async function sharedPicture(ask: SketchAsk, hub = askHub()) {
  const mine = await designFileOf(ask);
  return 'data' in mine ? mine : ((await fileFrom(hub, 'designs/file', ask, null)) ?? mine);
}

async function fileFrom(hub: Ask | null, route: string, ask: SketchAsk, version: string | null) {
  const more = version === null ? '' : `&version=${encodeURIComponent(version)}`;
  const got = await hub?.(`${route}?${query(ask)}${more}`).catch(() => null);
  return got?.ok ? { type: 'text/html; charset=utf-8', data: Buffer.from(await got.arrayBuffer()) } : null;
}

// Before a sketch is changed here: brings in the versions this Mac lacks, so the next one follows the newest.
export async function bringIn(ask: SketchAsk, hub = askHub(), root = heldRoot()) {
  const theirs = await read<Held>(hub, `held?${query(ask)}`);
  if (!theirs) return;
  const cwd = (await designAt(ask))?.cwd;
  const into = cwd ? { root: path.dirname(cwd), project: path.basename(cwd) } : { root, project: theirs.project };
  const held = { ...theirs, project: into.project };
  for (const v of hold(held, into.root)) {
    const file = await fileFrom(hub, 'sketch/file', { ...ask, screen: v.screen }, String(v.version));
    if (file) holdFile({ ...held, ...v }, file.data, into.root);
  }
  hold(held, into.root);
}

// A design with one of its screens, for bringIn.
export async function heldDesign(ask: SketchAsk): Promise<Held | null> {
  const at = await designAt(ask);
  if (!at) return null;
  const { run, list, versions } = at.state;
  const own = { ...list, screens: list.screens.filter((s) => s.id === ask.screen) };
  const design = { run, list: own, versions: versions.filter((v) => v.screen === ask.screen) };
  return { project: path.basename(at.cwd), slug: ask.slug, design };
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

async function send(cwd: string, slug: string, { run, list, versions }: SavedDesign, hub: Ask) {
  const at = { project: path.basename(cwd), slug };
  const offer = async () => {
    const got = await hub('held', json({ ...at, design: { run, list, versions } }));
    if (!got.ok) throw new Error(`the Mac with the hub answered HTTP ${got.status}`);
    return ((await got.json()) as { wants: Wanted[] }).wants;
  };
  let sent = 0;
  for (const v of await offer()) {
    // As a turn that is drawing left it alone, and else the file.
    const kept = designFile(cwd, slug, versionFile(v.screen, v.version));
    const file = 'data' in kept ? kept : readVersion(cwd, slug, v.screen, v.version);
    if ('problem' in file) continue;
    const q = new URLSearchParams({ ...at, screen: v.screen, version: String(v.version) });
    const got = await hub(`held/file?${q}`, { method: 'POST', body: new Uint8Array(file.data) });
    if (!got.ok) throw new Error(`the Mac with the hub answered HTTP ${got.status}`);
    sent++;
  }
  if (sent) await offer();
  return sent;
}

// Sends the designs that changed since the last time. seen: when each state.json was sent, by its path.
export async function sendDesigns(repos: string[], hub: Ask, seen: Map<string, number>) {
  let sent = 0;
  for (const cwd of repos.filter((repo) => existsSync(repo)))
    for (const slug of designSlugs(cwd)) {
      const file = onDisk(path.join(cwd, designDir(slug), 'state.json'));
      const at = statSync(file, { throwIfNoEntry: false })?.mtimeMs;
      const state = at && seen.get(file) !== at ? readState(cwd, slug) : null;
      if (!at || !state) continue;
      if (state.versions.length) sent += await send(cwd, slug, state, hub);
      seen.set(file, at);
    }
  return sent;
}

// Looks for changed designs all the time, since plans, builds and chats each write their own.
export function startSharing() {
  const seen = new Map<string, number>();
  let failed = '';
  const round = async () => {
    try {
      const hub = askHub();
      const sent = hub ? await sendDesigns(projectRepos(await hubRows('items')), hub, seen) : 0;
      if (sent) log('board', `sent ${sent} drawings to the Mac with the hub`);
      failed = '';
    } catch (err) {
      // Said once, not every round that Mac is away.
      if (failed !== errText(err)) log('board', 'could not send drawings', err);
      failed = errText(err);
    } finally {
      setTimeout(round, EVERY_MS);
    }
  };
  setTimeout(round, 5_000);
}
