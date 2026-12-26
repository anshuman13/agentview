import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { ReviewAction, ReviewFile, ReviewHunk, ReviewState } from '../../../../shared/protocol.js';
import { fileDiff, revertBlock } from '../../../../shared/text/lineDiff.js';
import { errText, inside } from '../../../../shared/util.js';
import { log } from '../../log.js';
import { safeResolve, writeFileText } from '../../workspace/files.js';
import { tooOld, undone } from '../../workspace/kept/undone.js';
import type { AgentSession } from '../session.js';
import { nameChanges } from './changeNames.js';
import { type Before, type Reviewed, reviewStore } from './reviewStore.js';

const MAX_TEXT = 1_000_000;
const KEPT_REVIEWS = 5;
export const STALE = 'This change was edited since; open the file to undo it';
const NO_TEXT = 'The text before this turn is no longer kept; open the file to undo it';
export const TOO_OLD = 'Too old to bring back. Copies are kept for 30 days.';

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
  if (b.text === null) return { file: createdFile(rel, now.text), text: now.text };
  if (b.text === now.text) return null;
  const hunks = hunksOf(b.text, now.text);
  // A change too large to show line by line is kept or reviewed in Changes.
  if (hunks.reduce((n, h) => n + h.del.length + h.add.length, 0) > MAX_LINES)
    return { file: { path: rel, hunks: [], binary: true, large: true }, text: b.text };
  return {
    file: hunks.length ? { path: rel, hunks: withAround(now.text, hunks) } : { path: rel, hunks, binary: true },
    text: b.text,
  };
}

const AROUND = 3;

const linesOf = (text: string) => text.replace(/\n$/, '').split('\n');

function createdFile(path: string, text: string): ReviewFile {
  const lines = linesOf(text);
  return { path, hunks: [], created: true, ...(lines.length > MAX_LINES ? { large: true } : { lines }) };
}

// The unchanged lines right before and after each change, to show it in its place.
function withAround(now: string, hunks: ReviewHunk[]): ReviewHunk[] {
  const lines = linesOf(now);
  return hunks.map((h) => {
    const [at, end] = [h.line - 1, h.line - 1 + h.add.length];
    return { ...h, before: lines.slice(Math.max(0, at - AROUND), at), after: lines.slice(end, end + AROUND) };
  });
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

// The whole text of a file with only the changes in `gone` undone.
function without(before: string, all: string, hunks: ReviewHunk[], gone: number[]) {
  const left = hunks.map((h) => ({ ...h, state: undefined as ReviewState | undefined }));
  let text = all;
  for (const k of gone) {
    const next = undoHunk(before, text, left, k);
    if (next === null) throw new Error(STALE);
    left[k].state = 'undone';
    text = next;
  }
  return text;
}

const MAX_LINES = 400;

const marks = (f: ReviewFile): Array<{ state?: ReviewState }> => (f.hunks.length ? f.hunks : [f]);

// Whether an answer changes a change in this state. One you name can be decided again, and Undo all takes the kept
// ones along.
function takes(action: ReviewAction, state: ReviewState | undefined, one: boolean, all: boolean) {
  if (action === 'back') return state === 'undone';
  if (action === 'undo' && (one || all)) return state !== 'undone';
  return one ? state !== 'kept' : !state;
}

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
    for (const [id, r] of this.saved) {
      if (r.event.at < at) continue;
      if (r.copy) undone.drop(r.copy.owner, id);
      this.saved.delete(id);
    }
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
    // One with undone changes stays, so they can still be brought back.
    for (const [old, r] of [...this.saved].slice(0, -KEPT_REVIEWS))
      if (r.event.undoneAt) r.texts = {};
      else this.saved.delete(old);
    this.save();
    this.s.pushEvent(event);
    void nameChanges(files, dir, () => {
      if (this.saved.has(id)) this.tell(event);
    }).catch((err) => log('chat', 'could not name the changes', err));
  }

  // back takes one undo back, so the change waits for you again. Rejects with why when some of it could not be done.
  act(id: string, action: ReviewAction, file?: string, hunk?: number) {
    return this.next(() => this.apply(id, action, file, hunk));
  }

  // One at a time, in the order they came.
  private next<T>(run: () => Promise<T>) {
    const done = this.chain.then(run);
    this.chain = done.then(
      () => undefined,
      () => undefined,
    );
    return done;
  }

  private async apply(id: string, action: ReviewAction, file?: string, hunk?: number) {
    const ev = this.s.eventById(id);
    if (ev?.kind !== 'review') throw new Error('These changes are no longer kept');
    const missed = new Set<string>();
    try {
      for (const f of ev.files) {
        if (file !== undefined && f.path !== file) continue;
        const one = hunk !== undefined;
        const which = one ? [hunk].filter((k) => marks(f)[k]) : [...marks(f).keys()];
        const open = which.filter((k) => takes(action, marks(f)[k].state, one, file === undefined));
        if (!open.length) continue;
        const why = await this.decide(f, open, action, id).catch(errText);
        if (why) missed.add(why);
      }
    } finally {
      this.decided(ev);
    }
    if (missed.size) throw new Error([...missed].join('. '));
  }

  // Why not, when a change could not be undone or brought back.
  private async decide(f: ReviewFile, open: number[], action: ReviewAction, id: string) {
    if (action === 'undo') return f.binary ? undefined : this.undoFile(f, open, this.saved.get(id));
    for (const k of open) {
      if (marks(f)[k].state === 'undone') await this.redo(id, f, k);
      marks(f)[k].state = action === 'keep' ? 'kept' : undefined;
    }
  }

  private decided(ev: Reviewed['event']) {
    ev.result = ev.files.every((f) => marks(f).every((m) => m.state)) ? summary(ev.files) : undefined;
    this.tell(ev);
  }

  private tell(event: Reviewed['event']) {
    this.save();
    this.s.emit({ type: 'event', event });
  }

  private async undoFile(f: ReviewFile, open: number[], r?: Reviewed) {
    const text = r?.texts[f.path];
    if (!r || text === undefined) return NO_TEXT;
    const { event } = r;
    const owner = r.copy?.owner ?? this.session ?? event.id;
    if (!r.copy || !undone.read(owner, event.id)) r.copy = { owner, marks: {} };
    const settle = await undone.keep(owner, event.id, r.dir, safeResolve(r.dir, f.path));
    const done: number[] = [];
    let why: string | undefined;
    try {
      for (const k of open) {
        if (!(await this.undo(f, k, r.dir, text))) {
          why = STALE;
          continue;
        }
        marks(f)[k].state = 'undone';
        done.push(k);
      }
    } finally {
      await settle(done.length > 0);
      if (done.length) {
        r.copy.marks[f.path] = [...(r.copy.marks[f.path] ?? []), ...done];
        event.undoneAt = Date.now();
        event.back = undefined;
      }
    }
    return why;
  }

  // One undone change of a file back in it. The others stay undone.
  private async redo(id: string, f: ReviewFile, k: number) {
    const { copy, event, owner, marked } = this.copyOf(id);
    const rest = (marked[f.path] ?? []).filter((x) => x !== k);
    const before = this.saved.get(id)?.texts[f.path];
    if (rest.length && before === undefined) throw new Error(NO_TEXT);
    await undone.redo(owner, id, copy, f.path, rest.length ? (all) => without(before ?? '', all, f.hunks, rest) : null);
    if (rest.length) marked[f.path] = rest;
    else delete marked[f.path];
    if (!Object.keys(marked).length) event.undoneAt = undefined;
  }

  private async undo(f: ReviewFile, k: number, dir: string, text: string) {
    const abs = safeResolve(dir, f.path);
    const now = await readFile(abs, 'utf8').catch(() => null);
    if (f.created) {
      if (now !== text) return false;
      await rm(abs, { force: true });
      return true;
    }
    const back = now === null ? null : undoHunk(text, now, f.hunks, k);
    if (back === null) return false;
    await writeFileText(dir, f.path, back);
    return true;
  }

  private copyOf(id: string) {
    const r = this.saved.get(id);
    if (!r?.copy || !r.event.undoneAt) throw new Error('There are no undone changes to bring back');
    if (tooOld(r.event.undoneAt)) throw new Error(TOO_OLD);
    const copy = undone.read(r.copy.owner, id);
    if (!copy) throw new Error('The copy of these changes is gone');
    if (!existsSync(copy.dir)) throw new Error('The folder of these changes is gone');
    return { copy, event: r.event, owner: r.copy.owner, marked: r.copy.marks };
  }

  // The files that changed after the undo. Bringing the changes back writes over them.
  async changedSince(id: string) {
    await this.chain;
    return undone.changed(this.copyOf(id).copy);
  }

  // over: the changed files you agreed to write over.
  bringBack(id: string, over: string[]) {
    return this.next(() => this.putBack(id, over));
  }

  private async putBack(id: string, over: string[]) {
    const { copy, event, owner, marked } = this.copyOf(id);
    const changed = (await undone.changed(copy)).filter((f) => !over.includes(f));
    if (changed.length) throw new Error(`Changed since you undid it: ${changed.join(', ')}`);
    try {
      await undone.putBack(owner, id, copy, (rel) => {
        const all = event.files.flatMap((f) => (f.path === rel ? marks(f) : []));
        const back = marked[rel] ?? [];
        for (const k of back) all[k].state = 'kept';
        event.back = (event.back ?? 0) + back.length;
        delete marked[rel];
      });
      event.undoneAt = undefined;
    } finally {
      this.decided(event);
    }
  }
}
