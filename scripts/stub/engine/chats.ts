// Six chats whose builds run on the engine, one in each state of the build page: b1 has a plan that waits for Build all,
// b2 a running build and an older one, b3 a task that asks, b4 a finished build, b5 a build at night that has found more work, b6 the morning after one. The server's own plan, engine, views and
// routes answer over a project in a temp folder per chat. What you press changes them until the stub stops.
import { rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRoutes } from '../../../server/src/http/buildRoutes';
import { designRoutes } from '../../../server/src/http/designRoutes';
import type { Ctx, Entry, RouteDeps } from '../../../server/src/http/routeTypes';
import type { BuildAsk } from '../../../server/src/host/protocol';
import { runField } from '../../../server/src/host/liveFields';
import { readState, writeState } from '../../../server/src/session/build/design/designFiles';
import { flowOf, isOver, linesOf, runOf, viewOf } from '../../../server/src/session/build/engine/view';
import { takeApproved } from '../../../server/src/session/build/plan/planActs';
import { readPlan, revOf, writePlanFile } from '../../../server/src/session/build/plan/planFiles';
import { writePlan } from '../../../server/src/session/build/plan/writePlan';
import { Runs } from '../../../server/src/session/build/runs';
import { versionPath } from '../../../shared/build/design';
import { CUT } from '../../../shared/build/plan/testPlan';
import type { BuildAct, ChatEvent, PlanAct } from '../../../shared/protocol';
import { errText } from '../../../shared/util';
import { act } from './acts';
import { page } from './pages';
import { PlanPresses, write } from './planPresses';
import { PlayedBuild } from './play';
import {
  DID,
  DIFFERENCES,
  FOUND_PLAN,
  FOUND_SMALL,
  LOOK_FOR,
  NOW_FILE,
  PASSWORD,
  PLAN,
  RECAP,
  REPORT_PLAN,
  REVIEW,
  SHIPPING,
  SLUG,
  TALKS,
  TERMS,
  talkEvents,
} from './refunds';
import { transcript } from './transcripts';

const MIN = 60_000;
const ROOT = path.join(os.tmpdir(), `agentview-stub-engine-${process.env.STUB_PORT ?? 7788}`);
// What the apps show as the project.
const PROJECT = '/demo-shop';
const TITLES = {
  b1: ['plan', 'Refunds: plan'],
  b2: ['running', 'Refunds: running'],
  b3: ['question', 'Refunds: question'],
  b4: ['done', 'Refunds: done'],
  b5: ['night', 'Refunds: night'],
  b6: ['night', 'Refunds: morning'],
} as const;

type Wire = {
  // To the windows that show this chat, and to its state there.
  event: (chat: string, event: ChatEvent) => void;
  session: (chat: string, patch: object) => void;
  // The runs or the chat list changed.
  listed: () => void;
};

type Chat = {
  id: string;
  title: string;
  cwd: string;
  sessionId: string;
  events: ChatEvent[];
  builds: PlayedBuild[];
  plan: { slug: string; at: number };
};

// The build up to 8 of 12, at its third feature: it started 48 minutes before `late`. back: the review sent the form back,
// which is one task more.
function untilEight(p: PlayedBuild, at: (ago: number) => void, late: number, back = false) {
  const then = (ago: number) => at(ago + late);
  then(48);
  p.send({ kind: 'begin' });
  then(43);
  p.shot(1, 'order');
  p.done(1);
  then(38);
  p.done(2);
  then(33);
  p.shot(3, 'order');
  p.done(3);
  then(31);
  p.ends(REVIEW);
  then(30);
  p.lost(4);
  then(25);
  p.shot(4, 'form', true);
  p.done(4);
  then(22);
  p.shot(5, 'form', true);
  p.done(5);
  then(19);
  p.shot(6, 'form');
  p.done(6);
  then(17);
  p.ends(REVIEW, back ? { form: DIFFERENCES } : {});
  if (back) {
    then(16);
    p.shot(13, 'form');
    p.done(13);
    p.ends(REVIEW, { form: DIFFERENCES.slice(1, 2) });
  }
  then(14);
  p.done(7);
  then(10);
  p.done(8);
  then(1);
  p.send({ kind: 'set', atOnce: 3 });
}

function untilDone(p: PlayedBuild, at: (ago: number) => void) {
  untilEight(p, at, 154, true);
  at(150);
  p.blocked(9, SHIPPING);
  at(131);
  p.send({ kind: 'answer', task: 9, text: 'Items only' });
  at(120);
  p.done(11);
  at(112);
  p.blocked(12, PASSWORD);
  at(96);
  p.shot(9, 'list');
  p.done(9);
  at(60);
  p.shot(10, 'list');
  p.done(10);
  at(52);
  p.ends(REVIEW);
  at(50);
  p.send({ kind: 'set_aside', task: 12 });
  at(35);
  p.ends(REVIEW);
  at(6);
  p.ends(RECAP);
}

// All of the plan by itself, then something small that a search found, which is built now.
function untilFound(p: PlayedBuild, at: (ago: number) => void, late: number, asks = false) {
  const then = (ago: number) => at(ago + late);
  untilEight(p, at, late + 72, true);
  then(62);
  p.shot(9, 'list');
  p.done(9);
  then(50);
  p.shot(10, 'list');
  p.done(10);
  then(42);
  p.ends(REVIEW);
  then(34);
  p.done(11);
  then(26);
  if (asks) p.blocked(12, PASSWORD);
  else {
    p.done(12);
    then(20);
    p.ends(REVIEW);
  }
  then(12);
  p.ends({ found: FOUND_SMALL });
}

function untilMorning(p: PlayedBuild, at: (ago: number) => void) {
  untilFound(p, at, 230, true);
  at(210);
  p.done(14);
  at(200);
  p.ends(REVIEW);
  at(170);
  p.ends({ found: FOUND_PLAN });
  at(140);
  p.ends({});
  at(110);
  p.ends({});
  at(60);
  p.send({ kind: 'time' });
  p.ends({});
  at(57);
  p.ends(REVIEW);
  at(54);
  p.ends(RECAP);
}

export class EngineChats {
  private readonly runs = new Runs(null);
  private readonly chats = new Map<string, Chat>();
  private readonly routes: Record<string, Entry<Ctx>>;
  private readonly plans = new PlanPresses({
    read: (chat, at) => this.read(this.at(chat.id), at),
    say: (chat, kind, text) => this.say(this.at(chat.id), kind, text),
    build: (chat, title, night) => {
      const p = this.build(this.at(chat.id));
      if (night) p.send({ kind: 'set', ...night });
      this.say(this.at(chat.id), 'system', `${title}: build started`);
      p.send({ kind: 'begin' });
    },
  });
  private made = 0;

  constructor(private wire: Wire) {
    rmSync(ROOT, { recursive: true, force: true });
    const now = Date.now();
    for (const [id, [talk, title]] of Object.entries(TITLES)) this.open(id, title, talk, now);
    const running = this.at('b2');
    this.terms(running, now);
    this.build(running, now - 48 * MIN).script(now, (at) => untilEight(running.builds[1], at, 0));
    const asks = this.at('b3');
    this.build(asks, now - 52 * MIN).script(now, (at) => {
      untilEight(asks.builds[0], at, 4);
      at(2);
      asks.builds[0].blocked(9, SHIPPING);
    });
    const done = this.at('b4');
    this.build(done, now - 202 * MIN).script(now, (at) => untilDone(done.builds[0], at));
    const night = this.at('b5');
    this.build(night, now - 132 * MIN).script(now, (at) => {
      at(132);
      this.untilLate(night.builds[0], now + 300 * MIN);
      untilFound(night.builds[0], at, 0);
    });
    const morning = this.at('b6');
    writePlan({ cwd: morning.cwd, chat: morning.sessionId, input: { ...REPORT_PLAN, cut: [] }, at: now - 170 * MIN });
    this.build(morning, now - 362 * MIN).script(now, (at) => {
      at(362);
      this.untilLate(morning.builds[0], now - 60 * MIN);
      untilMorning(morning.builds[0], at);
    });
    for (const chat of this.chats.values()) {
      for (const p of chat.builds) this.show(chat, p);
      chat.events.push(...chat.builds.flatMap((p) => linesOf(p.b)));
      chat.events.sort((a, b) => a.at - b.at);
    }
    const d = {
      chats: () => new Map([...this.chats].map(([id, { cwd, sessionId }]) => [id, { id, cwd, sessionId }])),
      runs: () => [],
      host: { req: async (req: { op: string; id: string }) => this.asked(req) },
    } as unknown as RouteDeps;
    this.routes = { ...designRoutes(d), ...buildRoutes(d) };
  }

  has = (id: string | null) => this.chats.has(id ?? '');
  // The array the chat lives in, which grows.
  events = (id: string) => this.at(id).events;
  // What a client gets as the runs of all chats.
  runList = () => this.runs.shown();

  session(id: string) {
    const { sessionId, plan } = this.at(id);
    return { id, sessionId, plan, cwd: PROJECT, running: false, tree: { branch: 'refunds' } };
  }

  rows() {
    return [...this.chats.values()].map(({ id, title, sessionId, events }) => ({
      id,
      sessionId,
      cwd: PROJECT,
      title,
      running: false,
      pending: 0,
      status: 'Idle',
      provider: 'claude',
      lastActive: events.at(-1)?.at ?? 0,
      ...runField(this.runs.activeFor(id)),
    }));
  }

  // One of the build's routes for a chat, null for any other request.
  async reply(method: string, url: URL, text: string): Promise<Response | null> {
    const { pathname: at } = url;
    const chat = url.searchParams.get('chat');
    if (at === '/api/file') return this.specFile(method, url);
    if (at === '/api/chat/build-flow' && this.has(chat)) return Response.json(this.flow(this.at(chat ?? '')));
    const route = /^\/api\/build\/(plan|run)(\/|$)/.test(at) && this.routes[`${method} ${at}`];
    if (!route) return null;
    // Every other chat of the stub has no plan and no build on the engine.
    if (!this.has(chat) && method === 'GET' && /\/(plan|run)$/.test(at)) return Response.json(null);
    let body: unknown = null;
    if (typeof route.body === 'object') {
      const parsed = route.body.safeParse(JSON.parse(text || '{}'));
      if (!parsed.success) return Response.json({ error: parsed.error.message }, { status: 400 });
      body = parsed.data;
    }
    const got = await route.run({ url, method, body, ip: '', req: new Request(url) });
    if (got instanceof Response) return got;
    const { status, body: said } = (got ?? {}) as { status?: number; body?: unknown };
    return status ? Response.json(said, { status }) : Response.json(got);
  }

  // The buttons today's apps have for a run.
  command(chat: string | null, cmd: { type?: string; run?: string; op?: 'stop' | 'pause' | 'resume' }) {
    const p = this.has(chat) && this.at(chat ?? '').builds.find((x) => x.b.id === cmd.run);
    if (cmd.type !== 'run' || !cmd.op || !p) return;
    try {
      act(p, { op: cmd.op });
    } catch (err) {
      console.error(`stub engine: ${errText(err)}`);
    }
  }

  // Brings the running build of b2 on: `asks` makes one of its tasks ask, `check` ends its feature with a check that waits
  // for you.
  play(what: string) {
    const p = this.at('b2').builds[1];
    if (what === 'asks') p.blocked(9, SHIPPING);
    else if (what === 'check') {
      p.stuck = true;
      for (const n of [9, 10]) p.done(n);
    } else throw new Error('Send asks or check');
    return 'ok';
  }

  private at(id: string) {
    const chat = this.chats.get(id);
    if (!chat) throw new Error(`No chat ${id}`);
    return chat;
  }

  private open(id: string, title: string, talk: keyof typeof TALKS, now: number) {
    const cwd = path.join(ROOT, id);
    const sessionId = `s-${id}`;
    write(cwd, NOW_FILE, page('order', 'now'));
    for (const s of ['order', 'form', 'list']) write(cwd, versionPath(SLUG, s, 1), page(s, 'drawn'));
    const events = talkEvents(id, TALKS[talk], now);
    const { saved } = writePlan({ cwd, chat: sessionId, input: { ...PLAN, cut: CUT }, at: events[1].at });
    this.chats.set(id, { id, title, cwd, sessionId, events, builds: [], plan: { slug: SLUG, at: saved.at } });
  }

  // The approved plan as a build that has not begun.
  private build(chat: Chat, startedAt?: number) {
    this.approved(chat);
    const { spec, features, title } = takeApproved(chat.cwd, SLUG);
    const o = { home: chat.cwd, chat: chat.sessionId, spec, features, title, plan: SLUG, helpers: 2 };
    return this.add(chat, new PlayedBuild({ ...o, id: this.id(chat) }, DID, startedAt));
  }

  private approved(chat: Chat) {
    const saved = readPlan(chat.cwd, SLUG);
    const state = readState(chat.cwd, SLUG);
    if (!saved || !state) throw new Error('The drawings of this plan cannot be read');
    state.approved = Object.fromEntries(Object.entries(saved.drawn).map(([id, d]) => [id, d.version]));
    writeState(chat.cwd, SLUG, state);
    writePlanFile(chat.cwd, { ...saved, approved: { rev: revOf(saved), at: Date.now() } });
  }

  private untilLate(p: PlayedBuild, until: number) {
    p.send({ kind: 'set', until, more: LOOK_FOR });
  }

  private terms(chat: Chat, now: number) {
    write(chat.cwd, TERMS.path, TERMS.text);
    const o = { home: chat.cwd, chat: chat.sessionId, spec: TERMS.path, title: TERMS.title, helpers: 1 };
    const p = this.add(chat, new PlayedBuild({ ...o, id: this.id(chat) }, TERMS.did, now - 300 * MIN));
    p.script(now, (at) => {
      at(300);
      p.send({ kind: 'begin' });
      for (const n of [1, 2, 3]) {
        at(300 - n * 6);
        p.done(n);
      }
      at(278);
      p.ends({ checked: 'The text matches the plan, and every link opens.', unchecked: [], findings: [] });
      at(275);
      p.ends({ parts: [], left: [], unchecked: [] });
    });
  }

  private id = (chat: Chat) => `${chat.id}-build${chat.builds.length + 1}`;

  private add(chat: Chat, p: PlayedBuild) {
    chat.builds.push(p);
    p.changed = (before) => {
      const old = new Set(linesOf(before).map((l) => l.id));
      this.show(chat, p);
      for (const line of linesOf(p.b)) if (!old.has(line.id)) this.wire.event(chat.id, line);
      this.wire.listed();
    };
    return p;
  }

  private show(chat: Chat, { b }: PlayedBuild) {
    this.runs.show({ ...runOf(b), cwd: PROJECT }, { chatId: chat.id, sessionId: chat.sessionId });
  }

  private pick(chat: Chat, id?: string) {
    const goesOn = chat.builds.find(({ b }) => !isOver(b) && b.build.status !== 'waiting');
    const p = id ? chat.builds.find((x) => x.b.id === id) : (goesOn ?? chat.builds.at(-1));
    if (id && !p) throw new Error('This chat has no such build');
    return p;
  }

  private flow(chat: Chat) {
    const p = this.pick(chat);
    return p ? flowOf(p.b) : null;
  }

  // What the server asks its host.
  private asked(req: { op: string; id: string }) {
    const chat = this.at(req.id);
    if (req.op === 'plan') {
      const { slug, act: a } = req as unknown as { slug: string; act: PlanAct };
      return this.plans.act(chat, slug, a);
    }
    const ask = req as unknown as BuildAsk & { run?: string };
    const p = this.pick(chat, ask.run);
    if (ask.ask === 'view') {
      const all = chat.builds.map((x) => x.b);
      return p ? viewOf(p.b, all, {}) : null;
    }
    if (ask.ask === 'history') return p?.b.build.history ?? [];
    if (!p) throw new Error(ask.ask === 'transcript' ? 'Nothing has run for this task yet' : 'This chat has no build');
    if (ask.ask === 'transcript') return transcript(p.b, p.said[ask.task] ?? [], ask);
    if (ask.ask === 'act') return this.pressed(chat, p, ask.act);
    if (!p.b.design) throw new Error('This build has no design');
    return { cwd: p.b.home, slug: p.b.design };
  }

  private pressed(chat: Chat, p: PlayedBuild, a: BuildAct) {
    const other = chat.builds.some((x) => x !== p && !isOver(x.b));
    if (a.op !== 'good' && p.b.build.status === 'done' && other) throw new Error('Another build of this chat runs now');
    act(p, a);
    return null;
  }

  // The windows read the plan again.
  private read(chat: Chat, at: number) {
    chat.plan = { slug: SLUG, at };
    this.wire.session(chat.id, { plan: chat.plan });
  }

  private say(chat: Chat, kind: 'user' | 'assistant' | 'system', text: string) {
    const base = { id: `${chat.id}-said${++this.made}`, text, at: Date.now() };
    this.wire.event(chat.id, kind === 'assistant' ? { ...base, kind, streaming: false } : { ...base, kind });
    this.wire.listed();
  }

  // The full spec, which the ··· menu opens.
  private specFile(method: string, url: URL) {
    const rel = /(?:^|\/)(\.mekk\/specs\/(?:refunds|terms-page)\.md)$/.exec(url.searchParams.get('path') ?? '')?.[1];
    const id = url.searchParams.get('chat');
    const chat = this.has(id) ? this.at(id ?? '') : this.at('b2');
    if (method !== 'GET' || !rel) return null;
    const file = Bun.file(path.join(chat.cwd, rel));
    return file
      .text()
      .then((content) => Response.json({ path: rel, content, original: content, mtime: 1, encoding: 'utf8' }));
  }
}
