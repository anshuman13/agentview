import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { designDir, MAX_DESIGN_BYTES, versionFile } from '../../../shared/build/design.js';
import { KEBAB } from '../../../shared/build/fields.js';
import { BadRequest } from '../../../shared/node/http.js';
import {
  readState,
  versionFiles,
  writeIn,
  writeState,
  type SavedDesign,
  type SavedVersion,
} from '../session/build/design/designFiles.js';

// Designs that came from another Mac, one folder per project with .mekk/designs in it like the project itself. The Mac
// with the hub has those of every Mac, and the others one they are asked to change and do not have.

export const heldRoot = () => path.join(os.homedir(), '.mekk', 'board');

const PROJECT = /^[\w-][\w.-]{0,99}$/;
const ID = new RegExp(`^${KEBAB}$`);

export type HeldAt = { project: string; slug: string };
export type Wanted = Pick<SavedVersion, 'screen' | 'version'>;

export const heldBody = z.object({
  project: z.string().regex(PROJECT),
  slug: z.string().regex(ID),
  design: z.object({
    list: z.looseObject({
      title: z.string(),
      screens: z.array(
        z.looseObject({ id: z.string().regex(ID), name: z.string(), app: z.enum(['desktop', 'phone']) }),
      ),
    }),
    versions: z.array(z.looseObject({ screen: z.string().regex(ID), version: z.number().int().min(1).max(9999) })),
  }),
});
export type Held = HeldAt & { design: Pick<SavedDesign, 'run' | 'list' | 'versions'> };

function folderOf({ project, slug }: HeldAt, root: string) {
  if (!PROJECT.test(project) || !ID.test(slug)) throw new BadRequest('No such design');
  return path.join(root, project);
}

// The folders of these projects, all of them when none is given.
export function heldFolders(repos: string[], root = heldRoot()) {
  const names = new Set(repos.map((repo) => path.basename(repo)));
  return existsSync(root)
    ? readdirSync(root)
        .filter((name) => PROJECT.test(name) && (!names.size || names.has(name)))
        .map((name) => path.join(root, name))
    : [];
}

const key = (v: Wanted) => `${v.screen}.${v.version}`;

function joined(old: SavedDesign | null, { run, list }: Held['design'], versions: SavedVersion[]): SavedDesign {
  const ids = new Set(list.screens.map((s) => s.id));
  const screens = [...(old?.list.screens.filter((s) => !ids.has(s.id)) ?? []), ...list.screens];
  return {
    listed: true,
    reason: '',
    before: {},
    approved: {},
    unseen: [],
    notes: [],
    rounds: 0,
    pictures: {},
    ...old,
    run: old?.run ?? run,
    list: { ...list, screens },
    draw: screens.map((s) => s.id),
    versions,
  };
}

// Takes in the versions whose file is here, and answers which files it still needs.
export function hold(held: Held, root = heldRoot()): Wanted[] {
  const cwd = folderOf(held, root);
  const { slug, design } = held;
  const old = readState(cwd, slug);
  const have = new Set(old?.versions.map(key));
  const files = new Set((existsSync(cwd) ? versionFiles(cwd, slug) : []).map((f) => key({ ...f, screen: f.id })));
  const news = design.versions.filter((v) => !have.has(key(v)));
  const here = news.filter((v) => files.has(key(v)));
  const versions = [...(old?.versions ?? []), ...here].sort((a, b) => a.version - b.version);
  const next = joined(old, design, versions);
  if (versions.length && JSON.stringify(next) !== JSON.stringify(old)) writeState(cwd, slug, next);
  return news.filter((v) => !files.has(key(v))).map(({ screen, version }) => ({ screen, version }));
}

// One file of a design, which shows once hold has its version. One that is known stays as it is.
export function holdFile(at: HeldAt & Wanted, data: Buffer, root = heldRoot()) {
  const cwd = folderOf(at, root);
  const { slug, screen, version } = at;
  if (!ID.test(screen) || !Number.isInteger(version) || version < 1) throw new BadRequest('No such version');
  if (data.length > MAX_DESIGN_BYTES) throw new BadRequest('This version is over 1 MB');
  if (readState(cwd, slug)?.versions.some((v) => key(v) === key(at))) return;
  writeIn(cwd, designDir(slug), versionFile(screen, version), data);
}
