import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { ReviewFile, ReviewHunk, ReviewState } from '../../../../shared/protocol.js';
import { fileDiff, revertBlock } from '../../../../shared/text/lineDiff.js';
import { errText, inside } from '../../../../shared/util.js';
import { safeResolve, writeFileText } from '../../workspace/files.js';
import type { AgentSession } from '../session.js';
import { type Before, type Reviewed, reviewStore } from './reviewStore.js';

const MAX_TEXT = 1_000_000;
const KEPT_REVIEWS = 5;
export const STALE = 'This change was edited since; open the file to undo it';
const NO_TEXT = 'The text before this turn is no longer kept; open the file to undo it';

function readText(abs: string): Before {
  try {
    if (statSync(abs).size > MAX_TEXT) return { text: null, binary: true };
    const buf = readFileSync(abs);
    return buf.subarray(0, 8192).includes(0) ? { text: null, binary: true } : { text: buf.toString('utf8') };
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? { text: null } : { text: null, binary: true };
  }
}

function changeOf(rel: string, b: Before, now: Before): { file: ReviewFile; text?: string } | null {
  if (b.binary || now.binary) return { file: { path: rel, hunks: [], binary: true } };
  if (now.text === null) return null;
  if (b.text === null) return { file: { path: rel, hunks: [], created: true }, text: now.text };
  if (b.text === now.text) return null;
  const hunks = hunksOf(b.text, now.text);
  // A change too large to show line by line is kept or reviewed in Changes.
  if (hunks.reduce((n, h) => n + h.del.length + h.add.length, 0) > MAX_LINES)
    return { file: { path: rel, hunks: [], binary: true, large: true }, text: b.text };
  return { file: hunks.length ? { path: rel, hunks } : { path: rel, hunks, binary: true }, text: b.text };
}

export function hunksOf(before: string, now: string): ReviewHunk[] {
  const out: ReviewHunk[] = [];
  let line = 0;
  let open: ReviewHunk | null = null;
  for (const [mark, text] of fileDiff(before, now)) {
    if (mark === ' ') {
      open = null;
      line++;
      continue;
    }
    if (!open) {
      open = { line: line + 1, del: [], add: [] };
      out.push(open);
    }
    if (mark === '-') open.del.push(text);
    else {
      open.add.push(text);
      line++;
    }
  }
  return out;
}

const same = (a: ReviewHunk, b: ReviewHunk) =>
  a.del.join('\n') === b.del.join('\n') && a.add.join('\n') === b.add.join('\n');

export function undoHunk(before: string, now: string, hunks: ReviewHunk[], k: number): string | null {
  const h = hunks[k];
  const nth = hunks.slice(0, k).filter((x) => x.state !== 'undone' && same(x, h)).length;
  const at = hunksOf(before, now).flatMap((x, i) => (same(x, h) ? [i] : []))[nth];
  return at === undefined ? null : revertBlock(before, now, at);
}

const MAX_LINES = 400;

const marks = (f: ReviewFile): Array<{ state?: ReviewState }> => (f.hunks.length ? f.hunks : [f]);

function summary(files: ReviewFile[]) {
  const all = files.flatMap(marks);
  const kept = all.filter((m) => m.state === 'kept').length;
  const undone = all.filter((m) => m.state === 'undone').length;
  const parts = [];
  if (kept) parts.push(`Kept ${kept}`);
  if (undone) parts.push(kept ? `undid ${undone}` : `Undid ${undone}`);
  return parts.join(', ');
}

// Files Claude edits during a turn, kept as they were before the first edit so the user can keep or undo each change afterwards.
// They are saved with the chat, so a restart loses neither the setting nor a card.
export class Review {
  private before = new Map<string, Before>();
  // The code folder the texts in before were read from.
  private dir = '';
  // The turn that runs still gets its card when you turn the review off: that counts from the next message.
  private reviewing = false;
  private saved = new Map<string, Reviewed>();
  // The session all this is saved under. A fork has none until it gets its own, so it never writes its parent's.
  private session: string | null = null;
  private chain = Promise.resolve();

  constructor(private s: AgentSession) {}

  private rel(file: string) {
    const abs = path.resolve(this.s.codeDir, file);
    return inside(abs, path.resolve(this.s.codeDir)) ? path.relative(this.s.codeDir, abs) : null;
  }

  get cards() {
    return [...this.saved.values()].map((r) => r.event).filter((e) => e.at < this.s.back.from);
  }

  // A saved chat opens. A turn the restart cut off gets its card now.
  load(session: string) {
    this.session = session;
    const { kept, turn } = reviewStore.read(session);
    for (const r of kept.reviews) this.saved.set(r.event.id, r);
    this.s.log.weave(this.cards);
    if (kept.on) this.s.setSession({ review: true });
    if (!turn) return;
    this.before = new Map(Object.entries(turn.before));
    this.finish(turn.dir);
  }

  // The chat got its session, or went on in a new one.
  bind(session: string) {
    if (session === this.session) return;
    this.session = session;
    if (this.s.state.session.review || this.saved.size) this.save();
    if (this.before.size) this.saveTurn();
  }

  choose(on: boolean) {
    const { running, review } = this.s.state.session;
    this.reviewing = Boolean(running && (this.reviewing || review));
    this.s.setSession({ review: on });
    this.save();
  }

  // The chat went back and on from there, so the cards since then are gone.
  dropFrom(at: number) {
    for (const [id, r] of this.saved) if (r.event.at >= at) this.saved.delete(id);
    this.save();
  }

  save() {
    const on = Boolean(this.s.state.session.review);
    if (this.session) reviewStore.keep(this.session, { on, reviews: [...this.saved.values()] });
  }

  private saveTurn() {
    if (!this.session) return;
    const { dir, before } = this;
    reviewStore.keepTurn(this.session, before.size ? { dir, before: Object.fromEntries(before) } : null);
  }

  // Called before an edit tool runs, so the first call for a file reads its text from before the turn.
  capture(file: string) {
    const rel = this.rel(file);
    const { codeDir } = this.s;
    if (!(this.s.state.session.review || this.reviewing) || !rel || (this.before.has(rel) && this.dir === codeDir))
      return;
    if (!this.before.has(rel)) this.before.set(rel, readText(path.resolve(codeDir, rel)));
    this.dir = codeDir;
    this.saveTurn();
  }

  finish(dir = this.s.codeDir) {
    this.reviewing = false;
    if (!this.before.size) return;
    const before = this.before;
    this.before = new Map();
    this.card(before, dir);
    this.saveTurn();
  }

  private card(before: Map<string, Before>, dir: string) {
    const files: ReviewFile[] = [];
    const texts: Record<string, string> = {};
    for (const [rel, b] of before) {
      const change = changeOf(rel, b, readText(path.resolve(dir, rel)));
      if (!change) continue;
      files.push(change.file);
      if (change.text !== undefined) texts[rel] = change.text;
    }
    if (!files.length) return;
    const id = randomUUID();
    const event: Reviewed['event'] = { id, kind: 'review', files, at: Date.now() };
    this.saved.set(id, { event, dir, texts });
    for (const old of [...this.saved.keys()].slice(0, -KEPT_REVIEWS)) this.saved.delete(old);
    this.save();
    this.s.pushEvent(event);
  }

  act(id: string, action: 'keep' | 'undo', file?: string, hunk?: number) {
    this.chain = this.chain
      .then(() => this.apply(id, action, file, hunk))
      .catch((err) => this.s.system(`Could not ${action} the change: ${errText(err)}`, true));
  }

  private async apply(id: string, action: 'keep' | 'undo', file?: string, hunk?: number) {
    const ev = this.s.eventById(id);
    if (ev?.kind !== 'review') return;
    for (const f of ev.files) if (!file || f.path === file) await this.applyFile(id, f, action, hunk);
    if (ev.files.every((f) => marks(f).every((m) => m.state))) ev.result = summary(ev.files);
    this.save();
    this.s.emit({ type: 'event', event: ev });
  }

  private async applyFile(id: string, f: ReviewFile, action: 'keep' | 'undo', hunk?: number) {
    for (const [k, m] of marks(f).entries()) {
      if (m.state || (hunk !== undefined && hunk !== k)) continue;
      if (action === 'undo' && !(await this.undo(f, k, this.saved.get(id)))) continue;
      m.state = action === 'keep' ? 'kept' : 'undone';
    }
  }

  private async undo(f: ReviewFile, k: number, from?: Reviewed) {
    if (f.binary) return false;
    const text = from?.texts[f.path];
    if (!from || text === undefined) return this.refuse(NO_TEXT);
    const abs = safeResolve(from.dir, f.path);
    const now = await readFile(abs, 'utf8').catch(() => null);
    if (f.created) {
      if (now !== text) return this.refuse(STALE);
      await rm(abs, { force: true });
      return true;
    }
    const back = now === null ? null : undoHunk(text, now, f.hunks, k);
    if (back === null) return this.refuse(STALE);
    await writeFileText(from.dir, f.path, back);
    return true;
  }

  private refuse(why: string) {
    this.s.system(why, true);
    return false;
  }
}
