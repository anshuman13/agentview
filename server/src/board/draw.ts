import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cardChats, linkChat } from '../../../shared/board/board.js';
import type { SketchAct } from '../../../shared/board/sketch.js';
import { designDir, designMeta, isPhone, slugOf, versionFile } from '../../../shared/build/design.js';
import type { ChatEvent, ServerMessage } from '../../../shared/protocol.js';
import { errText } from '../../../shared/util.js';
import { hubPush, hubRows, type HubRow } from '../integrations/assistant.js';
import { log } from '../log.js';
import {
  designFile,
  designSlugs,
  dropVersion,
  keepAsIs,
  keepVersion,
  readState,
  readVersion,
  restoreVersion,
  versionFiles,
  writeIn,
  writeState,
  type SavedDesign,
  type SavedVersion,
} from '../session/build/design/designFiles.js';
import { firstSentence } from '../session/build/runs.js';
import type { AgentSession } from '../session/session.js';
import { promptOnDisk } from '../workspace/mekk.js';
import { sketchBrief } from './drawBrief.js';
import {
  BOARD_RUN,
  dropDrawing,
  findDrawing,
  joined,
  readDrawings,
  saveDrawing,
  type Ask,
  type Drawing,
} from './drawings.js';
import { findCard, linked } from './sketch.js';

// Draws the sketches of the Board's tasks in the task's own chat: one version per turn, and what you ask meanwhile is
// for the version after it.

export type DrawDeps = {
  // A saved chat that can draw in this project, null when it cannot.
  open: (id: string, cwd: string) => Promise<AgentSession | null>;
  make: (cwd: string, title: string) => Promise<AgentSession>;
  live: (chatId: string) => AgentSession | undefined;
  bySession: (session: string) => AgentSession | undefined;
  tell: (m: ServerMessage) => void;
};

type Place = Pick<Drawing, 'cwd' | 'slug' | 'screen'>;
type Card = Record<string, unknown>;

const words = (value: unknown) => (typeof value === 'string' ? value : '');
const isEmpty = (ask: Ask) => !ask.text && !ask.notes.length;

function stateOf({ cwd, slug }: Place) {
  const state = readState(cwd, slug);
  if (!state) throw new Error('This design cannot be read');
  return state;
}

const versionsOf = (state: SavedDesign, screen: string) => state.versions.filter((v) => v.screen === screen);
const newestOf = (state: SavedDesign, screen: string) =>
  Math.max(0, ...versionsOf(state, screen).map((v) => v.version)) || undefined;

// Also after a file that no turn has reported yet.
const nextOf = ({ cwd, slug, screen }: Place, state: SavedDesign) =>
  Math.max(
    newestOf(state, screen) ?? 0,
    ...versionFiles(cwd, slug).flatMap((f) => (f.id === screen ? [f.version] : [])),
  ) + 1;

function addVersion({ cwd, slug }: Place, version: SavedVersion, data: Buffer) {
  keepVersion(cwd, slug, version.screen, version.version, data);
  // Read again: a plan may have written it during the turn.
  const state = stateOf({ cwd, slug, screen: version.screen });
  const others = state.versions.filter((v) => v.screen !== version.screen || v.version !== version.version);
  state.versions = [...others, version].sort((a, b) => a.version - b.version);
  writeState(cwd, slug, state);
}

// The page a turn drew, null when there is none.
function drawnPage({ cwd, slug, screen, version }: Drawing) {
  const got = readVersion(cwd, slug, screen, version);
  if ('problem' in got || !/<html[\s>]/i.test(got.data.toString('utf8'))) return null;
  return got;
}

const drawingOf = (message: string) => readDrawings().find((d) => d.message === message);

function isDrawn(message: string) {
  const drawing = drawingOf(message);
  return Boolean(drawing && drawnPage(drawing));
}

type Result = Extract<ChatEvent, { kind: 'result' }>;

function failureOf({ stopped, isError, text }: Result) {
  if (stopped) return 'The chat was stopped';
  return isError ? firstSentence(text) || 'The turn failed' : '';
}

export class SketchDraws {
  // Your changes and the ends of turns, one at a time.
  private last: Promise<unknown> = Promise.resolve();
  // The chats made for a card, by its id: the hub learns of one only when it has a session.
  private made = new Map<string, string>();

  constructor(private d: DrawDeps) {}

  private serial<T>(f: () => Promise<T>): Promise<T> {
    const run = this.last.then(f, f);
    this.last = run.catch(() => undefined);
    return run;
  }

  // Answers which sketch it is about.
  act(card: string, act: SketchAct) {
    return this.serial(async () => {
      if (act.op === 'draw') return this.first(card, act.text.trim());
      const { slug, screen } = act;
      const found = await linked({ card, slug, screen });
      if (!found) throw new Error('This task has no such sketch');
      const at = { cwd: found.cwd, slug, screen };
      if (act.op === 'newest') this.makeNewest(card, at, act.version);
      else await this.change(found.card, card, at, act);
      return { slug, screen };
    });
  }

  private tell({ card, slug, screen }: Omit<Place, 'cwd'> & { card: string }, version: number, state: Said) {
    this.d.tell({ type: 'sketch', card, slug, screen, version, state });
  }

  private open(at: Place) {
    const d = findDrawing(at);
    return d?.state === 'drawing' && this.d.live(d.chatId) ? d : null;
  }

  private makeNewest(card: string, at: Place, version: number) {
    if (this.open(at)) throw new Error('A new version is being drawn. Wait until it is done');
    const { cwd, slug, screen } = at;
    const state = stateOf(at);
    const old = versionsOf(state, screen).find((v) => v.version === version);
    const file = designFile(cwd, slug, versionFile(screen, version));
    if (!old || 'problem' in file)
      throw new Error('problem' in file ? file.problem : 'This sketch has no such version');
    if (version === newestOf(state, screen)) return;
    const next = nextOf(at, state);
    writeIn(cwd, designDir(slug), versionFile(screen, next), file.data);
    addVersion(at, { ...old, version: next, at: Date.now(), summary: `Version ${version} again` }, file.data);
    this.tell({ card, ...at }, next, 'done');
  }

  private async change(card: Card, id: string, at: Place, act: Extract<SketchAct, { op: 'change' }>) {
    const open = this.open(at);
    const newest = newestOf(stateOf(at), at.screen);
    const { text, notes = [], version } = act;
    const asked: Ask = {
      text: text.trim(),
      notes,
      ...(version && { on: version, ...(version !== newest && { from: version }) }),
    };
    if (open) {
      if (isEmpty(asked)) throw new Error('Say what should change');
      saveDrawing({ ...open, waiting: joined(open.waiting, asked) });
      return this.tell(open, open.version, 'drawing');
    }
    const old = findDrawing(at);
    const ask = isEmpty(asked) ? joined(old?.ask, old?.waiting) : asked;
    if (isEmpty(ask)) throw new Error('Say what should change');
    await this.send(id, card, at, ask, await this.chatOf(id, card, at.cwd));
  }

  // Draw one: a design of its own with one screen.
  private async first(id: string, text: string) {
    const found = await findCard({ card: id });
    if (!found) throw new Error('This task is gone');
    const cwd = found.repos.find((repo) => existsSync(repo));
    if (!cwd) throw new Error('No task of this project has a folder on this Mac');
    const { card } = found;
    // A comma would split the name in the "Screens:" line of a spec.
    const name = firstSentence(words(card.title) || text, 60).replace(/[,\s]+/g, ' ');
    const screen = slugOf(name, 'sketch');
    const taken = new Set(found.repos.flatMap(designSlugs));
    let slug = screen;
    for (let n = 2; taken.has(slug); n++) slug = `${screen}-${n}`;
    const chat = await this.chatOf(id, card, cwd);
    const app = isPhone(`${name} ${text} ${words(card.text)}`) ? 'phone' : 'desktop';
    writeState(cwd, slug, {
      run: BOARD_RUN,
      list: { title: name, screens: [{ id: screen, name, app, change: 'new', why: text }] },
      listed: true,
      reason: '',
      draw: [screen],
      versions: [],
      before: {},
      approved: {},
      unseen: [],
      notes: [],
      rounds: 0,
      pictures: {},
    });
    await this.send(id, card, { cwd, slug, screen }, { text, notes: [] }, chat);
    return { slug, screen };
  }

  // The task's own chat: the last of its chats that can draw here, else a new one.
  private async chatOf(id: string, card: Card, cwd: string) {
    const made = this.d.live(this.made.get(id) ?? '');
    if (made?.cwd === cwd) return made;
    for (const chat of cardChats(words(card.chats)).reverse()) {
      const open = await this.d.open(chat, cwd).catch((err) => log('board', `could not open chat ${chat}`, err));
      if (open) return open;
    }
    const chat = await this.d.make(cwd, words(card.title));
    this.made.set(id, chat.id);
    return chat;
  }

  private async send(card: string, { title, text }: Card, at: Place, ask: Ask, chat: AgentSession) {
    const { cwd, slug, screen } = at;
    const state = stateOf(at);
    const drawn = state.list.screens.find((s) => s.id === screen);
    if (!drawn) throw new Error('This design has no such screen');
    for (const v of versionsOf(state, screen)) keepAsIs(cwd, slug, screen, v.version);
    const version = nextOf(at, state);
    const message = randomUUID();
    const drawing: Drawing = { card, ...at, version, ask, state: 'drawing', chatId: chat.id, message };
    saveDrawing(drawing);
    this.noteSession(chat, message);
    this.tell(drawing, version, 'drawing');
    const task = { title: words(title), text: words(text) };
    const from = ask.from ?? newestOf(state, screen);
    const brief = sketchBrief({ task, slug, screen: drawn, version, from, ask });
    const stop = this.follow(chat, message);
    chat.prompt(promptOnDisk(cwd, brief), message).catch((err) => {
      stop();
      void this.ended(message, errText(err));
    });
  }

  // Waits for the end of the turn that has this message. begun: it runs already.
  private follow(chat: AgentSession, message: string, begun = false) {
    let why = '';
    const end = (failed: string) => {
      off();
      void this.ended(message, failed);
    };
    const result = (r: Result) => {
      why = failureOf(r);
      // Messages behind it keep the chat running after this version is done.
      if (!why && r.text && isDrawn(message)) end('');
    };
    const session = () => {
      this.noteSession(chat, message);
      const sent = chat.log.get(message);
      const waits = sent?.kind === 'user' && Boolean(sent.queued);
      if (chat.state.session.running) {
        begun ||= Boolean(sent) && !waits;
      } else if (waits) {
        // The turn before it failed, so the message is held back. Retry sends it again.
        void chat.unqueue(message);
        end('The chat stopped before it came to this');
      } else if (begun) end(why || (chat.failed ? 'The turn failed' : ''));
    };
    const off = chat.onMessage((m) => {
      if (m.type === 'session') session();
      else if (begun && m.type === 'event' && m.event.kind === 'result') result(m.event);
    });
    return off;
  }

  // Saves the chat with the drawing and on the card once its session is known.
  private noteSession(chat: AgentSession, message: string) {
    const session = chat.firstSession ?? chat.state.session.sessionId;
    const drawing = drawingOf(message);
    if (!session || !drawing || drawing.session === session) return;
    saveDrawing({ ...drawing, session });
    linkToCard(drawing.card, session).catch((err) => log('board', `could not link chat ${session} to its card`, err));
  }

  private ended(message: string, why: string) {
    return this.serial(async () => {
      const drawing = drawingOf(message);
      if (drawing?.state !== 'drawing') return;
      let left = drawing;
      try {
        this.take(drawing, why);
        // Dropped first, because the apps read the sketch again when they hear of it.
        if (!drawing.waiting) dropDrawing(drawing);
        this.tell(drawing, drawing.version, 'done');
        if (!drawing.waiting) return;
        left = { ...drawing, version: drawing.version + 1, ask: drawing.waiting, waiting: undefined };
        const { cwd, slug, screen, card } = drawing;
        const found = await findCard({ card });
        if (!found) throw new Error('This task is gone');
        const chat = this.d.live(drawing.chatId) ?? (await this.chatOf(card, found.card, cwd));
        await this.send(card, found.card, { cwd, slug, screen }, drawing.waiting, chat);
      } catch (err) {
        saveDrawing({
          ...left,
          ask: joined(left.ask, left.waiting),
          waiting: undefined,
          state: 'failed',
          why: errText(err),
        });
        this.tell(left, left.version, 'failed');
      }
    });
  }

  // Takes in what the turn drew. Earlier versions stay as they were, and a failed turn leaves no file.
  private take(drawing: Drawing, why: string) {
    const { cwd, slug, screen, version } = drawing;
    for (const v of versionsOf(stateOf(drawing), screen))
      if (v.version !== version) restoreVersion(cwd, slug, screen, v.version);
    const page = why ? null : drawnPage(drawing);
    if (!page) {
      dropVersion(cwd, slug, screen, version);
      throw new Error(why || 'The chat drew no new version');
    }
    addVersion(drawing, { screen, version, at: page.at, ...designMeta(page.data.toString('utf8')) }, page.data);
  }

  closed(chatId: string) {
    for (const d of readDrawings())
      if (d.state === 'drawing' && d.chatId === chatId) void this.ended(d.message, 'The chat that drew it was closed');
  }

  // After a restart of the host: a chat that goes on draws on, and the others are done or failed.
  resume() {
    for (const d of readDrawings().filter((x) => x.state === 'drawing')) {
      const chat = d.session ? this.d.bySession(d.session) : undefined;
      if (chat) saveDrawing({ ...d, chatId: chat.id });
      if (chat?.state.session.running) this.follow(chat, d.message, true);
      else void this.ended(d.message, drawnPage(d) ? '' : 'Mekk was restarted while it was drawn');
    }
  }
}

type Said = Extract<ServerMessage, { type: 'sketch' }>['state'];

async function linkToCard(id: string, session: string) {
  const card = (await hubRows('items')).find((r: HubRow) => r.id === id);
  const chats = card && linkChat(words(card.chats), session);
  if (!chats) return;
  await hubPush([{ table: 'items', id, profile: card.profile, updated_at: Date.now(), fields: { chats } }]);
}
