import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import {
  CHOOSE_PATH,
  LOOK_AT_BUILT,
  DESIGN_DIR,
  DESIGN_STATES,
  DESIGN_THEMES,
  MAX_DESIGN_BYTES,
  beforeFile,
  builtDir,
  builtFile,
  comparePath,
  designDir,
  parseVersionFile,
  versionFile,
  type ComparedScreen,
  type DesignNote,
  type DesignPath,
  type DesignScreen,
  type DesignState,
  type DrawAsk,
  type ScreenList,
} from '../../../../../shared/build/design.js';
import type { BuildDesign, BuildDesignScreen, BuildDesignVersion, ChatRun } from '../../../../../shared/protocol.js';
import { inside } from '../../../../../shared/util.js';
import { OLD_DIR } from '../../../../../shared/workspace/mekk.js';
import { onDisk } from '../../../workspace/mekk.js';

// The folder of a design, .mekk/designs/<slug>. The agent writes the versions there and may put anything in it, so
// each file is opened by a name the server knows, never through a link, and only up to a size.

const MAX_PICTURE_BYTES = 20_000_000;
const MAX_STATE_BYTES = 5_000_000;
const STATE_FILE = 'state.json';
// The server's copies of the versions. Without .html in the name, an edit across "*.html" does not reach them.
const KEPT = '.kept';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REFERENCE_FILE = /^([a-z0-9-]+)\.reference\.(png|jpg|webp)$/;
const BEFORE_FILE = /^([a-z0-9-]+)\.before\.(?:light|dark)\.png$/;
const BUILT_FILE = /^([a-z0-9-]+)\.(?:filled|empty|loading|failed)\.(?:light|dark)\.png$/;
// The screen as it is today, from a plan: a picture or an HTML drawing.
const NOW_FILE = /^([a-z0-9-]+)\.now\.(?:png|jpg|webp|html)$/;
const PICTURES = [REFERENCE_FILE, BUILT_FILE, BEFORE_FILE, NOW_FILE];

export type SavedVersion = {
  screen: string;
  version: number;
  at: number;
  summary: string;
  states: DesignState[];
  problem?: string;
};
export type DrawnVersion = { screen: string; version: number; from?: number };

// What Compare found in one run, and your answers.
export type SavedCompare = {
  run: string;
  // The screens the open turn compares.
  asked: string[];
  results: Record<string, ComparedScreen>;
  accepted: string[];
  // Your note on each screen that goes back once every screen has an answer.
  back: Record<string, string>;
  // A build that waits for nobody sends the differences back once.
  sent?: boolean;
};

// state.json: what the server knows of a design. The agent never writes it.
export type SavedDesign = {
  // The run that made the list.
  run: string;
  list: ScreenList;
  // False when the agent gave no list that can be used.
  listed: boolean;
  reason: string;
  // The ids of the screens this build designs.
  draw: string[];
  versions: SavedVersion[];
  // The last version of each screen from before this run, which are not a design for this request.
  before: Record<string, number>;
  shown?: { screen: string; version: number };
  approved: Record<string, number>;
  // Approved by the build itself.
  unseen: string[];
  notes: { screen: string; version: number; notes: DesignNote[] }[];
  // The open or last unfinished turn. drawings: what it must draw. changes: the versions your message is about, which it
  // may change or only answer. touched: what such a turn has started to write.
  turn?: { drawings: DrawnVersion[]; ask?: DrawAsk; changes?: DrawnVersion[]; touched?: DrawnVersion[] };
  // Drawing turns that ended well, in a build that waits for nobody.
  rounds: number;
  pictures: Record<string, string>;
  // You chose to go on without a design.
  skip?: boolean;
  // The screens without an approved design at that time.
  skipped?: string[];
  // A build that waits for nobody goes back to the design once for a screen its spec added.
  guarded?: boolean;
  // When the spec was asked for after the first turn.
  specFrom?: number;
  compare?: SavedCompare;
};

// What Compare does with a screen: beside its approved design, only its pictures, "Not designed", or nothing because you
// chose no pictures.
export function compareKind(s: SavedDesign, path: DesignPath | null, { id, change }: DesignScreen) {
  if (s.approved[id]) return 'design';
  if (s.skipped?.includes(id)) return path === 'none' ? null : 'picture';
  return change === 'small' ? 'picture' : 'undesigned';
}

// A screen Compare has a result of and that needs your answer.
export function needsAnswer(s: SavedDesign, path: DesignPath | null, screen: DesignScreen) {
  const { results = {}, accepted = [], back = {} } = s.compare ?? {};
  const { id } = screen;
  const kind = compareKind(s, path, screen);
  return (
    Boolean(results[id]) && (kind === 'design' || kind === 'undesigned') && !accepted.includes(id) && !(id in back)
  );
}

// The real path of a folder in the design, null when it is missing or a link leads elsewhere.
function folder(cwd: string, rel: string) {
  try {
    const want = onDisk(path.join(realpathSync(cwd), rel));
    return realpathSync(want) === want && statSync(want).isDirectory() ? want : null;
  } catch {
    return null;
  }
}

type Read = { data: Buffer; at: number } | { problem: 'gone' | 'large' };

function read(file: string, max: number): Read {
  let fd: number;
  try {
    // A pipe would block without O_NONBLOCK.
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return { problem: 'gone' };
  }
  try {
    const { size, mtimeMs } = fstatSync(fd);
    if (!fstatSync(fd).isFile()) return { problem: 'gone' };
    return size > max ? { problem: 'large' } : { data: readFileSync(fd), at: mtimeMs };
  } finally {
    closeSync(fd);
  }
}

export function readIn(cwd: string, rel: string, name: string, max: number): Read {
  const dir = path.basename(name) === name ? folder(cwd, rel) : null;
  return dir ? read(path.join(dir, name), max) : { problem: 'gone' };
}

// Renamed into place, so a link with that name is replaced and not followed.
export function writeIn(cwd: string, rel: string, name: string, data: string | Buffer) {
  mkdirSync(onDisk(path.join(cwd, rel)), { recursive: true });
  const dir = folder(cwd, rel);
  if (!dir) throw new Error(`${rel} is not a folder of the project`);
  const tmp = path.join(dir, `.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, data, { flag: 'wx' });
    renameSync(tmp, path.join(dir, name));
  } finally {
    rmSync(tmp, { force: true });
  }
}

const keptDir = (slug: string) => `${designDir(slug)}/${KEPT}`;
const keptName = (screen: string, version: number) => `${screen}.v${version}`;

export const readVersion = (cwd: string, slug: string, screen: string, version: number) =>
  readIn(cwd, designDir(slug), versionFile(screen, version), MAX_DESIGN_BYTES);

export const keepVersion = (cwd: string, slug: string, screen: string, version: number, data: Buffer) =>
  writeIn(cwd, keptDir(slug), keptName(screen, version), data);

const readKept = (cwd: string, slug: string, screen: string, version: number) =>
  readIn(cwd, keptDir(slug), keptName(screen, version), MAX_DESIGN_BYTES);

// Keeps a version that has no copy yet, as it is now.
export function keepAsIs(cwd: string, slug: string, screen: string, version: number) {
  if ('data' in readKept(cwd, slug, screen, version)) return;
  const now = readVersion(cwd, slug, screen, version);
  if ('data' in now) keepVersion(cwd, slug, screen, version, now.data);
}

// The version when it is no longer as it was kept, and null when it is.
export function changedVersion(cwd: string, slug: string, screen: string, version: number) {
  const kept = readKept(cwd, slug, screen, version);
  if ('problem' in kept) return null;
  const now = readVersion(cwd, slug, screen, version);
  return 'data' in now && now.data.equals(kept.data) ? null : now;
}

// Puts back a version that is no longer as it was kept. True when it did.
export function restoreVersion(cwd: string, slug: string, screen: string, version: number) {
  if (!changedVersion(cwd, slug, screen, version)) return false;
  const kept = readKept(cwd, slug, screen, version);
  if ('problem' in kept) return false;
  writeIn(cwd, designDir(slug), versionFile(screen, version), kept.data);
  return true;
}

export function dropVersion(cwd: string, slug: string, screen: string, version: number) {
  const dir = folder(cwd, designDir(slug));
  if (dir) rmSync(path.join(dir, versionFile(screen, version)), { force: true });
}

export function versionFiles(cwd: string, slug: string) {
  const dir = folder(cwd, designDir(slug));
  return dir ? readdirSync(dir).flatMap((name) => parseVersionFile(name) ?? []) : [];
}

export function designSlugs(cwd: string) {
  const slugs = [DESIGN_DIR, `${OLD_DIR}/designs`].flatMap((rel) => {
    const root = folder(cwd, rel);
    return root ? readdirSync(root) : [];
  });
  return [...new Set(slugs)].filter((slug) => SLUG.test(slug));
}

// The screens.json files written since then, newest first.
export function newLists(cwd: string, since: number) {
  return designSlugs(cwd)
    .flatMap((slug) => {
      const got = readIn(cwd, designDir(slug), 'screens.json', MAX_DESIGN_BYTES);
      // Clocks of some file systems count in whole seconds.
      return 'data' in got && got.at >= since - 1000 ? [{ slug, text: got.data.toString('utf8'), at: got.at }] : [];
    })
    .sort((a, b) => b.at - a.at);
}

export function readState(cwd: string, slug: string): SavedDesign | null {
  if (!SLUG.test(slug)) return null;
  const got = readIn(cwd, designDir(slug), STATE_FILE, MAX_STATE_BYTES);
  if ('problem' in got) return null;
  try {
    const s = JSON.parse(got.data.toString('utf8')) as SavedDesign | null;
    const whole =
      s?.list?.screens && s.versions && s.draw && s.approved && s.notes && s.unseen && s.pictures && s.before;
    return whole ? s : null;
  } catch {
    return null;
  }
}

export const writeState = (cwd: string, slug: string, state: SavedDesign) =>
  writeIn(cwd, designDir(slug), STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);

function pictureType(data: Buffer) {
  if (data.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'))) return 'png';
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  return data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null;
}

// Copies the picture the agent names into the design, when it is a picture inside the project. html: a drawing is fine
// too. Returns the name of the copy, the only one that is ever served.
function copyPicture(cwd: string, slug: string, as: string, image: string, html = false) {
  try {
    const root = realpathSync(cwd);
    const file = realpathSync(path.resolve(root, image));
    const drawn = html && path.extname(file) === '.html';
    const got = inside(file, root) ? read(file, drawn ? MAX_DESIGN_BYTES : MAX_PICTURE_BYTES) : null;
    const type = drawn ? 'html' : got && 'data' in got ? pictureType(got.data) : null;
    if (!got || !('data' in got) || !type) return null;
    const name = `${as}.${type}`;
    writeIn(cwd, designDir(slug), name, got.data);
    return name;
  } catch {
    return null;
  }
}

export const copyReference = (cwd: string, slug: string, screen: string, image: string) =>
  copyPicture(cwd, slug, `${screen}.reference`, image);

export const copyNow = (cwd: string, slug: string, screen: string, image: string) =>
  copyPicture(cwd, slug, `${screen}.now`, onDisk(path.resolve(cwd, image)), true);

// Forgets what an earlier turn of Compare left of these screens, so an old picture never stands for the new screen.
export function clearCompare(cwd: string, slug: string, ids: string[]) {
  const dir = folder(cwd, designDir(slug));
  if (dir) rmSync(path.join(dir, path.basename(comparePath(slug))), { force: true });
  const built = folder(cwd, builtDir(slug));
  if (!built) return;
  for (const id of ids)
    for (const state of DESIGN_STATES)
      for (const theme of DESIGN_THEMES) rmSync(path.join(built, builtFile(id, state, theme)), { force: true });
}

export function readCompare(cwd: string, slug: string) {
  const got = readIn(cwd, designDir(slug), path.basename(comparePath(slug)), MAX_STATE_BYTES);
  return 'data' in got ? got.data.toString('utf8') : null;
}

// Takes a picture of the built screen the agent names, under the name it is served by. False when it is no picture.
export function takeBuilt(cwd: string, slug: string, file: string, name: string) {
  const got = readIn(cwd, builtDir(slug), file, MAX_PICTURE_BYTES);
  if ('problem' in got || pictureType(got.data) !== 'png') return false;
  if (file !== name) writeIn(cwd, builtDir(slug), name, got.data);
  return true;
}

// Copies a picture of the built screen into the design, from anywhere in these folders. False when it is no picture.
export function keepBuilt(cwd: string, slug: string, file: string, folders: string[], name: string) {
  try {
    const real = realpathSync(file);
    if (!folders.some((f) => inside(real, realpathSync(f)))) return false;
    const got = read(real, MAX_PICTURE_BYTES);
    if ('problem' in got || pictureType(got.data) !== 'png') return false;
    writeIn(cwd, builtDir(slug), name, got.data);
    return true;
  } catch {
    return false;
  }
}

export const beforePictures = (cwd: string, slug: string, screen: string) =>
  DESIGN_THEMES.map((theme) => ({ theme, file: beforeFile(screen, theme) })).filter((b) =>
    hasFile(cwd, designDir(slug), b.file),
  );

function hasFile(cwd: string, rel: string, name: string) {
  const dir = folder(cwd, rel);
  return Boolean(dir && lstatSync(path.join(dir, name), { throwIfNoEntry: false })?.isFile());
}

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

const PROBLEMS = {
  gone: 'The file of this version is gone',
  large: 'This version is over 1 MB, too large to show',
};
export const problemOf = (p: 'gone' | 'large') => PROBLEMS[p];

// One file of a design by the name its view gives: a version, the picture of a reference, one of the built screen or one
// from before the build.
export function designFile(
  cwd: string,
  slug: string,
  name: string,
): { type: string; data: Buffer } | { problem: string } {
  const state = readState(cwd, slug);
  const version = parseVersionFile(name);
  const known = version
    ? state?.versions.some((v) => v.screen === version.id && v.version === version.version)
    : state?.list.screens.some((s) => s.id === PICTURES.map((p) => p.exec(name)?.[1]).find(Boolean));
  if (!known) return { problem: 'This design has no such file' };
  const dir = BUILT_FILE.test(name) ? builtDir(slug) : designDir(slug);
  const got = readIn(cwd, dir, name, version ? MAX_DESIGN_BYTES : MAX_PICTURE_BYTES);
  // A turn may be writing it: the finished one shows until that turn ends.
  const kept = version && 'data' in got ? readKept(cwd, slug, version.id, version.version) : got;
  if ('data' in kept) return { type: TYPES[path.extname(name).slice(1)], data: kept.data };
  if ('data' in got) return { type: TYPES[path.extname(name).slice(1)], data: got.data };
  return { problem: version ? problemOf(got.problem) : 'This picture is gone or too large' };
}

// What Compare has of a screen, for clients.
function builtView(cwd: string, run: ChatRun, s: SavedDesign, screen: DesignScreen): Partial<BuildDesignScreen> {
  const { slug = '', path: picked = null } = run.design ?? {};
  const { id } = screen;
  const kind = compareKind(s, picked, screen);
  const beforeBuild = DESIGN_THEMES.map((theme) => ({ theme, file: beforeFile(id, theme) })).filter(
    (b) => kind === 'picture' && hasFile(cwd, designDir(slug), b.file),
  );
  const before = beforeBuild.length > 0 && { beforeBuild };
  // Another build of the same design starts its own.
  if (s.compare?.run !== run.id) return { ...before };
  const { results, accepted, back } = s.compare;
  const result = results[id];
  const pictures = result?.pictures.filter((p) => hasFile(cwd, builtDir(slug), p.file)) ?? [];
  const problem = result?.problem ?? (pictures.length < (result?.pictures.length ?? 0) ? 'A picture is gone' : '');
  const waits = run.state === 'paused' && run.why === LOOK_AT_BUILT && needsAnswer(s, picked, screen);
  return {
    ...before,
    ...(kind === 'undesigned' && { undesigned: true }),
    ...(result && { built: { pictures, differences: result.differences, ...(problem && { problem }) } }),
    ...(waits && { waits }),
    ...(accepted.includes(id) && { accepted: true }),
    ...(id in back && { back: { text: back[id] } }),
  };
}

export function versionView(cwd: string, slug: string, v: SavedVersion): BuildDesignVersion {
  const { screen, problem, ...rest } = v;
  const got = readVersion(cwd, slug, screen, v.version);
  const now = 'problem' in got ? problemOf(got.problem) : problem;
  return { ...rest, file: versionFile(screen, v.version), ...(now && { problem: now }) };
}

function stepOf(run: ChatRun): BuildDesign['step'] {
  if (run.state === 'done' || run.phase === 'recap') return 'done';
  if (run.state === 'paused' && run.why === CHOOSE_PATH) return 'choose';
  if (run.phase === 'design' || run.phase === 'spec') return run.phase;
  return run.phase === 'compare' ? 'compare' : 'build';
}

// What clients get of the design of a run.
export function designView(cwd: string, run: ChatRun): BuildDesign | null {
  if (!run.design) return null;
  const { slug, path: picked, at } = run.design;
  const s = readState(cwd, slug);
  const head = { run: run.id, slug, at, step: stepOf(run), path: picked };
  if (!s) return { ...head, title: slug, reason: 'The state of this design cannot be read', screens: [] };
  const screens = s.list.screens.map((screen): BuildDesignScreen => {
    const { id } = screen;
    const own = <T extends { screen: string }>(list: T[]) => list.filter((x) => x.screen === id);
    return {
      ...screen,
      designed: s.draw.includes(id),
      versions: own(s.versions).map((v) => versionView(cwd, slug, v)),
      ...(s.approved[id] && { approved: s.approved[id] }),
      ...(s.unseen.includes(id) && { unseen: true }),
      notes: own(s.notes).map(({ version, notes }) => ({ version, notes })),
      ...(s.pictures[id] && { picture: s.pictures[id] }),
      ...builtView(cwd, run, s, screen),
    };
  });
  const { drawings = [], touched = [] } = s.turn ?? {};
  const drawing = [...drawings, ...touched].map(({ screen, version }) => ({ screen, version }));
  return {
    ...head,
    title: s.list.title,
    reason: s.reason,
    screens,
    ...(s.shown && { shown: s.shown }),
    ...(drawing.length > 0 && { drawing }),
  };
}
