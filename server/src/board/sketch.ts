import os from 'node:os';
import path from 'node:path';
import { CARD, projectOf } from '../../../shared/board/board.js';
import { readParts, type CardSketch, type LinkableSketch } from '../../../shared/board/sketch.js';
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

// The sketches of a card. A client names the card and the ids of a design and its screen, never a path: the folder
// comes from the Board's own rows and the file from the design's state.

// project: of a new task, which has no card yet.
export type SketchAsk = { card: string; project?: string | null; slug: string; screen: string };
type CardAsk = Pick<SketchAsk, 'card' | 'project'>;

// The images put in a task. They stay as long as the task may link them, unlike the files attached to a chat.
export const TASK_IMAGES = path.join(os.homedir(), '.mekk', 'task-images');

const text = (value: unknown) => (typeof value === 'string' ? value : null);

type CardFields = Record<string, unknown>;

const reposIn = (cards: CardFields[]) => [
  ...new Set(cards.flatMap((c) => text(c.repo) ?? []).filter((repo) => path.isAbsolute(repo))),
];

async function findCard({ card: id, project = null }: CardAsk) {
  const cards = (await hubRows('items')).filter((r) => r.status === CARD);
  const card = id ? cards.find((c) => c.id === id) : { repo: null, text: null, group_name: project };
  return card ? { card, repos: reposOf(card, cards) } : null;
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

// The first of the repos whose design has a version of this screen.
function findDesign(repos: string[], { slug, screen }: SketchAsk) {
  for (const cwd of repos) {
    const state = readState(cwd, slug);
    const drawn = state && screensOf(slug, state).find((s) => s.screen === screen);
    const versions = drawn ? versionsOf(state, screen) : [];
    if (drawn && versions.length) return { cwd, state, drawn, versions };
  }
  return null;
}

// The design of a sketch, only when the card's text links it.
async function linked(ask: SketchAsk) {
  const found = await findCard(ask);
  const design = found && findDesign(found.repos, ask);
  if (!design) return null;
  const parts = readParts(text(found.card.text), screensOf(ask.slug, design.state));
  return parts.some((p) => p.kind === 'sketch' && p.slug === ask.slug && p.screen === ask.screen) ? design : null;
}

export async function cardSketch(ask: SketchAsk): Promise<CardSketch | null> {
  const design = await linked(ask);
  if (!design) return null;
  const { cwd, drawn, versions } = design;
  const chat = readPlan(cwd, ask.slug)?.chat;
  return { ...drawn, versions: versions.map((v) => versionView(cwd, ask.slug, v)), ...(chat && { chat }) };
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
