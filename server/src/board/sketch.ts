import os from 'node:os';
import path from 'node:path';
import { CARD, cardChats, projectOf } from '../../../shared/board/board.js';
import { readParts, type CardSketch, type LinkableSketch, type SketchDrawing } from '../../../shared/board/sketch.js';
import { versionFile } from '../../../shared/build/design.js';
import { hubRows, type HubRow } from '../integrations/assistant.js';
import {
  designFile,
  designSlugs,
  readState,
  versionFiles,
  versionView,
  type SavedDesign,
} from '../session/build/design/designFiles.js';
import { readPlan } from '../session/build/plan/planFiles.js';
import { readImage } from '../workspace/files.js';
import { heldFolders } from './held.js';
import { BOARD_RUN, findDrawing, type Drawing } from './drawings.js';

// The sketches of a card. A client names the card and the ids of a design and its screen, never a path: the folder
// comes from the Board's own rows and the file from the design's state.

// project: of a new task, which has no card yet.
export type SketchAsk = { card: string; project?: string | null; slug: string; screen: string };
type CardAsk = Pick<SketchAsk, 'card' | 'project'>;

// The images put in a task. They stay as long as the task may link them, unlike the files attached to a chat.
export const TASK_IMAGES = path.join(os.homedir(), '.mekk', 'task-images');

const text = (value: unknown) => (typeof value === 'string' ? value : null);

type CardFields = Record<string, unknown>;

// The one that most of the cards have comes first.
function reposIn(cards: CardFields[]) {
  const count = new Map<string, number>();
  for (const repo of cards.flatMap((c) => text(c.repo) ?? []))
    if (path.isAbsolute(repo)) count.set(repo, (count.get(repo) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).map(([repo]) => repo);
}

// The folders whose designs a card can link.
export const projectRepos = (rows: CardFields[]) => {
  const repos = reposIn(rows.filter((r) => r.status === CARD));
  return [...repos, ...heldFolders(repos)];
};

export async function findCard({ card: id, project = null }: CardAsk) {
  const cards = (await hubRows('items')).filter((r) => r.status === CARD);
  const card: CardFields | undefined = id ? cards.find((c) => c.id === id) : { group_name: project };
  if (!card) return null;
  const repos = reposOf(card, cards);
  return { card, repos: [...repos, ...heldFolders(repos)] };
}

// Where a card's designs are: its own repo, else those of its project's cards, else those of the whole Board. Most
// cards have only a project.
export function reposOf(card: CardFields, cards: HubRow[]) {
  const project = projectOf(text(card.group_name));
  const same = project ? cards.filter((c) => projectOf(text(c.group_name)) === project) : [];
  return [[card], same, cards].map(reposIn).find((repos) => repos.length) ?? [];
}

const screensOf = (slug: string, s: SavedDesign) =>
  s.list.screens.map(({ id, name, app }) => ({ slug, screen: id, name, app }));

const versionsOf = (s: SavedDesign, screen: string) =>
  s.versions.filter((v) => v.screen === screen).sort((a, b) => a.version - b.version);

// The first of the repos whose design has a version of this screen, or has its first one drawn.
function findDesign(repos: string[], { slug, screen }: SketchAsk) {
  for (const cwd of repos) {
    const state = readState(cwd, slug);
    const drawn = state && screensOf(slug, state).find((s) => s.screen === screen);
    const versions = drawn ? versionsOf(state, screen) : [];
    if (drawn && (versions.length || findDrawing({ cwd, slug, screen }))) return { cwd, state, drawn, versions };
  }
  return null;
}

// The design of a sketch, only when the card's text links it.
export async function linked(ask: SketchAsk) {
  const found = await findCard(ask);
  const design = found && findDesign(found.repos, ask);
  if (!design) return null;
  const parts = readParts(text(found.card.text), screensOf(ask.slug, design.state));
  const links = parts.some((p) => p.kind === 'sketch' && p.slug === ask.slug && p.screen === ask.screen);
  return links ? { ...design, card: found.card } : null;
}

const drawingView = ({ state, version, ask, waiting, why, session }: Drawing): SketchDrawing => ({
  state,
  version,
  text: ask.text,
  notes: ask.notes,
  ...(waiting && { waiting: waiting.text }),
  ...(why && { why }),
  ...(session && { chat: session }),
});

type Found = NonNullable<ReturnType<typeof findDesign>> & { card: CardFields };

function sketchView({ cwd, state, drawn, versions, card }: Found): CardSketch {
  const { slug, screen } = drawn;
  // A design that Draw one made has no plan: the task's chat drew it.
  const own = state.run === BOARD_RUN ? cardChats(text(card.chats)).at(-1) : undefined;
  const chat = readPlan(cwd, slug)?.chat ?? own;
  const drawing = findDrawing({ cwd, slug, screen });
  return {
    ...drawn,
    versions: versions.map((v) => versionView(cwd, slug, v)),
    ...(chat && { chat }),
    ...(drawing && { drawing: drawingView(drawing) }),
  };
}

// Where the design of a sketch is on this Mac, also when no card links it.
export async function designAt(ask: SketchAsk) {
  const found = await findCard(ask);
  return found && findDesign(found.repos, ask);
}

export async function cardSketch(ask: SketchAsk) {
  const design = await linked(ask);
  return design && sketchView(design);
}

// The same for a sketch that Draw one just made, which the card's text does not link yet.
export async function madeSketch(ask: SketchAsk) {
  const found = await findCard(ask);
  const design = found && findDesign(found.repos, ask);
  return design && sketchView({ ...design, card: found.card });
}

const NONE = { problem: 'This task has no such sketch' };

// One version of a linked sketch, the newest without a number.
export async function sketchFile(ask: SketchAsk, version: string | null) {
  const design = await linked(ask);
  if (!design) return NONE;
  const wanted = version === null ? design.versions.at(-1)?.version : Number(version);
  return designFile(design.cwd, ask.slug, versionFile(ask.screen, wanted ?? 0));
}

// What Link a sketch offers: every screen with a version on disk, newest first.
export async function linkableSketches(ask: CardAsk): Promise<LinkableSketch[] | null> {
  const found = await findCard(ask);
  if (!found) return null;
  const all = found.repos.flatMap((cwd) =>
    designSlugs(cwd).flatMap((slug) => {
      const state = readState(cwd, slug);
      if (!state) return [];
      const files = versionFiles(cwd, slug);
      return screensOf(slug, state).flatMap((s) => {
        const last = versionsOf(state, s.screen).at(-1);
        const there = last && files.some((f) => f.id === s.screen && f.version === last.version);
        return there ? [{ ...s, title: state.list.title, version: last.version, at: last.at }] : [];
      });
    }),
  );
  // A link names no repo, so of two designs with one name only the one it would open is listed.
  const first = new Map<string, LinkableSketch>();
  for (const s of all) if (!first.has(`${s.slug}/${s.screen}`)) first.set(`${s.slug}/${s.screen}`, s);
  return [...first.values()].sort((a, b) => b.at - a.at);
}

// The newest version of a screen that the card can link.
export async function designFileOf(ask: SketchAsk) {
  const found = await findCard(ask);
  const design = found && findDesign(found.repos, ask);
  const last = design?.versions.at(-1);
  return design && last ? designFile(design.cwd, ask.slug, versionFile(ask.screen, last.version)) : NONE;
}

// An image in a card's text: one that was put in a task, else only one the card links.
export async function cardImage(card: string, file: string, dir = TASK_IMAGES) {
  if (!path.isAbsolute(file)) return null;
  if (path.dirname(path.resolve(file)) !== dir) {
    const found = await findCard({ card });
    const parts = readParts(text(found?.card.text), []);
    if (!parts.some((p) => p.kind === 'image' && p.path === file)) return null;
  }
  return readImage(dir, file).catch(() => null);
}
