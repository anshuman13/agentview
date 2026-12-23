// A build with a design on the stub's open chat, for POST /stub/build design-<step>: the server's own design code over a
// project in a temp folder, with the screens of designPages.ts in place of what an agent would draw and build. An answer
// in the app has the effect it has on the server, and the turn it starts ends after a second.
import { randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DesignActs } from '../../server/src/session/build/loop/designActs';
import { CompareStep } from '../../server/src/session/build/loop/compare';
import { DesignStep } from '../../server/src/session/build/loop/design';
import { STOPPED_BY_YOU, Runs } from '../../server/src/session/build/runs';
import type { AgentSession } from '../../server/src/session/session';
import { designRoutes } from '../../server/src/http/designRoutes';
import type { RouteDeps } from '../../server/src/http/routeTypes';
import { APPROVE, FAILED, PAUSED_BY_YOU } from '../../shared/build/build';
import {
  CHOOSE_PATH,
  LOOK_AT_BUILT,
  LOOK_AT_DESIGN,
  type DesignNote,
  type DesignPath,
  builtDir,
  comparePath,
  designDir,
  screensPath,
  versionPath,
} from '../../shared/build/design';
import { COMPARING } from '../../server/src/session/build/loop/designBriefs';
import { addTasks, specTasks } from '../../shared/build/specTasks';
import type { ChatEvent, ChatRun, DesignAct } from '../../shared/protocol';
import { errText } from '../../shared/util';
import { designPage, pictures } from './designPages';

const MIN = 60_000;
const TURN_MS = 1000;
const SLUG = 'memory-page';
const CWD = path.join(os.tmpdir(), `agentview-stub-design-${process.env.STUB_PORT ?? 7788}`);
const SPEC = `.mekk/specs/${SLUG}.md`;
const FIXTURES = path.join(import.meta.dir, 'fixtures/design');

const SCREENS = {
  title: 'Memory page',
  screens: [
    {
      id: 'memory',
      name: 'Memory',
      app: 'desktop',
      change: 'new',
      why: 'a page for what agents remember',
      reference: { name: 'Hub', image: 'pictures/hub.png' },
    },
    { id: 'learned', name: 'What a chat learned', app: 'desktop', change: 'layout', why: 'the list moves to a page' },
    { id: 'memory-phone', name: 'Memory on the phone', app: 'phone', change: 'new', why: 'the same page on the phone' },
    { id: 'search', name: 'Search', app: 'desktop', change: 'layout', why: 'memories join the results' },
    { id: 'sidebar', name: 'Sidebar', app: 'desktop', change: 'small', why: 'one more row' },
  ],
};
const NOTES: DesignNote[] = [
  { state: 'filled', x: 52.3, y: 15.1, under: 'Find a memory', text: 'Show who added a memory, and filter on it' },
  { state: 'empty', x: 52.3, y: 28.6, under: 'Add memory', text: 'One Add memory button is enough here' },
];

const at = (state: DesignNote['state'], x: number, y: number, text: string) => ({ state, x, y, text });
// What Compare finds the first time. A screen that went back has nothing left to find.
const FOUND: Record<string, { differences?: object[]; problem?: string }> = {
  memory: {
    differences: [
      at('filled', 50, 12.7, 'The filter sits too close to the title and the list.'),
      at('filled', 80, 6, 'The button says New memory, and the design says Add memory.'),
      at('empty', 80, 6, 'The button says New memory here too.'),
    ],
  },
  'memory-phone': { differences: [at('filled', 50, 97.5, 'The button touches the lower edge of the screen.')] },
  search: { problem: 'The search page needs the hub, which does not answer on its test port' },
};

const spec = (approved: Record<string, number>) => {
  const ref = (id: string) => {
    const name = SCREENS.screens.find((s) => s.id === id)?.name;
    return approved[id] ? `${name} (design v${approved[id]})` : `${name} (small)`;
  };
  const tasks = [
    ['Keep what a chat learned in one table', ''],
    ['Memory page with its own side list', ref('memory')],
    ['What a chat learned opens in the page', ref('learned')],
    ['Memories in the search, and a row in the sidebar', `${ref('search')}, ${ref('sidebar')}`],
    ['Memory page on the phone', ref('memory-phone')],
  ];
  const lines = tasks.map(([task, screens]) => `- [ ] ${task}\n${screens && `  Screens: ${screens}\n`}`).join('');
  return `# Memory page\nGoal: see and change what agents remember.\nFinal check: bun run check\nDesign: ${designDir(SLUG)}\n\n## Tasks\n${lines}`;
};

// Each step goes on from the one before it.
const STEPS = [
  'choose',
  'drawing',
  'waiting',
  'redraw',
  'spec',
  'approval',
  'build',
  'comparing',
  'compare',
  'done',
] as const;
type Step = (typeof STEPS)[number];
// The turn that draws version 4 fails.
const LOST = 'design-failed';
export const DESIGN_STATES = [...STEPS.map((s) => `design-${s}`), LOST];

export class DesignBuild {
  private readonly events: ChatEvent[] = [];
  private readonly runs = new Runs(null);
  private readonly run: ChatRun;
  private readonly step: DesignStep;
  private readonly compare: CompareStep;
  private readonly acts: DesignActs;
  private readonly routes: ReturnType<typeof designRoutes>;
  private md = '';
  private clock = Date.now() - 100 * MIN;
  // While the first steps are made: nothing is sent and no turn ends by itself.
  private made = false;
  private timer: Timer | undefined;

  private readonly steps: Record<Step, () => void> = {
    choose: () => {
      cpSync(path.join(FIXTURES, 'hub.png'), path.join(CWD, 'pictures/hub.png'));
      this.write(screensPath(SLUG), JSON.stringify(SCREENS));
      this.events.push({ id: 'design-ask', kind: 'user', text: `/build ${this.run.what}`, at: this.run.startedAt });
      this.step.decide(this.run, false);
      this.pause(CHOOSE_PATH, { phase: 'spec' });
    },
    drawing: () => this.acts.act({ op: 'path', path: 'design' }),
    waiting: () => {
      this.endTurn();
      this.send('memory', 1, 'Looks unfinished, and the chat list is still beside it.');
      this.endTurn();
      this.send('memory-phone', 1, 'Make the button wider.');
      this.endTurn();
      this.send('memory', 2, '', [{ state: 'filled', x: 80, y: 22.9, under: 'Forget', text: 'Too many buttons' }]);
      this.endTurn();
      this.approve('learned', 1);
      // A version whose file is gone, which can be neither shown nor approved.
      rmSync(path.join(CWD, versionPath(SLUG, 'memory-phone', 2)));
      this.acts.act({ op: 'notes', screen: 'memory', version: 3, notes: NOTES });
      this.acts.act({ op: 'show', screen: 'memory', version: 3 });
    },
    redraw: () => {
      this.send('memory', 3, 'Almost there.');
      this.write(versionPath(SLUG, 'memory', 4), designPage('memory', 4));
      this.step.touched(this.run);
    },
    spec: () => {
      this.endTurn();
      this.approve('memory', 4);
      this.approve('memory-phone', 1);
      this.approve('search', 1);
    },
    approval: () => this.endTurn(),
    build: () => this.resume(),
    comparing: () => this.endTurn(),
    compare: () => {
      this.endTurn();
      this.acts.act({ op: 'accept', screen: 'learned' });
      this.acts.act({ op: 'back', screen: 'memory-phone', text: 'Leave room for my thumb under the button' });
    },
    // The screen that went back is built and compared once more before the end.
    done: () => {
      for (const screen of ['memory', 'search', 'undo-dialog']) this.acts.act({ op: 'accept', screen });
      this.endTurn();
      this.endTurn();
      this.acts.act({ op: 'accept', screen: 'memory-phone' });
    },
  };

  // show: sends what the build is now to the windows.
  constructor(
    name: string,
    private show: () => void,
  ) {
    rmSync(CWD, { recursive: true, force: true });
    const who = { kind: 'build' as const, sessionId: 's1', chatId: 'c1', cwd: CWD };
    const id = this.runs.start({ ...who, title: 'Build: Memory page', what: 'Add a page for what agents remember' });
    this.run = this.runs.get(id) as ChatRun;
    this.run.startedAt = this.clock;
    const session = this.session();
    this.step = new DesignStep(session);
    this.compare = new CompareStep(session, this.step);
    this.acts = new DesignActs(session, this.step, this.compare, {
      run: () => this.run,
      goOn: () => this.goOn(),
      take: (run, picked) => this.take(run, picked),
      answered: () => this.start(),
      compared: () => this.answered(),
      resume: () => this.resume(),
    });
    this.routes = designRoutes({
      chats: () => new Map([['c1', { id: 'c1', cwd: CWD }]]),
      runs: () => this.runs.list(),
      host: { req: async ({ act }: { act: DesignAct }) => this.acts.act(act) },
    } as unknown as RouteDeps);
    const last = name === LOST ? 'design-redraw' : name;
    for (const step of STEPS.slice(0, DESIGN_STATES.indexOf(last) + 1)) this.steps[step]();
    if (name === LOST) this.pause(FAILED);
    this.made = true;
  }

  // The parts of a chat session that the design code uses.
  private session() {
    const push = (event: ChatEvent) => {
      // The first steps take their time from the clock of the versions, so each message is before its version.
      if (!this.made) this.clock += MIN;
      this.events.push(this.made ? event : { ...event, at: this.clock });
      this.changed();
    };
    const running = () => this.run.state === 'running';
    return {
      cwd: CWD,
      state: {
        events: [],
        session: {
          get running() {
            return running();
          },
        },
      },
      runs: { update: (_: string, patch: Partial<ChatRun>) => this.set(patch) },
      pushEvent: push,
      system: (text: string, error?: boolean) =>
        push({ id: randomUUID(), kind: 'system', text, at: Date.now(), ...(error && { error }) }),
      enqueue: () => this.start(),
    } as unknown as AgentSession;
  }

  state() {
    const { run, md, events } = this;
    // In place of what the build of build.ts has.
    const none = { spec: undefined, specAt: undefined, progress: undefined, task: undefined, setHelpers: undefined };
    const shown = { ...none, proofs: [], ...run };
    return { run: shown, md, events, title: SCREENS.title, running: run.state === 'running' };
  }

  // One of the design's routes, null for any other path.
  async reply(method: string, url: URL, text: string): Promise<Response | null> {
    const route = this.routes[`${method} ${url.pathname}`];
    if (!route) return null;
    let body: unknown = null;
    if (typeof route.body === 'object') {
      const parsed = route.body.safeParse(JSON.parse(text || '{}'));
      if (!parsed.success) return Response.json({ error: parsed.error.message }, { status: 400 });
      body = parsed.data;
    }
    const got = await route.run({ url, method, body, ip: '', req: new Request(url) });
    if (got instanceof Response) return got;
    const refused = got as { status?: number; body?: unknown } | null;
    return refused?.status ? Response.json(refused.body, { status: refused.status }) : Response.json(got);
  }

  // A command of the chat: the buttons of the run, the stop button and what you type.
  command(cmd: { type?: string; op?: string; text?: string; id?: string }) {
    if (cmd.type === 'run' && cmd.op === 'resume') this.resume();
    else if (cmd.type === 'run' && cmd.op === 'stop') this.end(STOPPED_BY_YOU);
    else if (cmd.type === 'run' || cmd.type === 'interrupt') this.pause(PAUSED_BY_YOU);
    else if (cmd.text && ['prompt', 'queue', 'steer'].includes(cmd.type ?? '')) this.typed(cmd.text, cmd.id);
  }

  close() {
    clearTimeout(this.timer);
  }

  private typed(text: string, id: string = randomUUID()) {
    try {
      if (this.acts.typedApproval(text, id)) return;
      this.events.push({ id, kind: 'user', text, at: Date.now() });
      // Outside the design step a message changes nothing here.
      this.acts.message(text);
    } catch (err) {
      console.error(`stub design: ${errText(err)}`);
    }
    this.changed();
  }

  private changed() {
    if (this.made) this.show();
  }

  private set(patch: Partial<ChatRun>) {
    this.runs.update(this.run.id, patch);
    this.changed();
  }

  private start(patch: Partial<ChatRun> = {}) {
    this.close();
    this.set({ state: 'running', why: '', ...patch });
    if (this.made) this.timer = setTimeout(() => this.endTurn(), TURN_MS);
  }

  private pause(why: string, patch: Partial<ChatRun> = {}) {
    this.close();
    if (this.run.state !== 'done') this.set({ state: 'paused', why, ...patch });
  }

  private end(why: string) {
    this.close();
    this.runs.end(this.run.id, why);
    this.changed();
  }

  private goOn() {
    this.start(this.run.phase === 'design' && this.step.isDone(this.run) ? { phase: 'spec' } : {});
  }

  private take(run: ChatRun, picked: DesignPath) {
    if (picked !== 'design') {
      this.step.leave(run, picked);
      return this.start({ phase: 'spec' });
    }
    const draws = this.step.begin(run);
    if (draws) this.start({ phase: 'design' });
    else this.pause(LOOK_AT_DESIGN, { phase: 'design' });
  }

  private resume() {
    const { run } = this;
    if (run.why === CHOOSE_PATH) return this.take(run, run.design?.path ?? 'design');
    if (run.why === LOOK_AT_DESIGN || run.why === LOOK_AT_BUILT) return;
    if (run.why === APPROVE) return this.work({ phase: 'task' });
    if (run.state === 'paused') this.goOn();
  }

  // Every built screen has your answer.
  private answered() {
    const back = this.compare.tasks(this.run, this.md);
    if (!back.length) return this.finish();
    this.md = addTasks(this.md, back);
    this.compare.started(this.run);
    this.work({ phase: 'task' });
  }

  // On the tasks: the first ones are done, and the next is in progress.
  private work(patch: Partial<ChatRun>) {
    if (!/\[x\]/.test(this.md)) this.md = this.md.replace('- [ ]', '- [x]');
    this.md = this.md.replace(/- \[ \] (.+)/, '- [ ] $1 (in progress: build)');
    this.start({ ...patch, ...this.progress() });
  }

  private progress(): Partial<ChatRun> {
    const tasks = specTasks(this.md);
    const done = tasks.filter((t) => t.done).length;
    const task = tasks.find((t) => !t.done)?.text;
    return { spec: SPEC, specAt: Date.now(), progress: `${done} of ${tasks.length}`, task };
  }

  private finish() {
    const { progress = '' } = this.run;
    this.set({ phase: 'recap', check: { result: 'passed', findings: [], fixes: 0 } });
    this.end(`${progress} done, checks passed`);
  }

  // What the agent leaves behind in each turn.
  private endTurn() {
    const { phase } = this.run;
    if (phase === 'design') return this.drawn();
    if (phase === 'spec') {
      this.md = spec(this.step.state(this.run).approved);
      return this.pause(APPROVE, this.progress());
    }
    return phase === 'task' ? this.built() : this.compared();
  }

  private write(rel: string, data: string) {
    const file = path.join(CWD, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, data);
    return file;
  }

  // Every message counts as one that asks for a redesign, so the versions add up.
  private drawn() {
    const { turn, versions } = this.step.state(this.run);
    const next = (screen: string) => versions.filter((v) => v.screen === screen).length + 1;
    const redesigns = (turn?.changes ?? []).map(({ screen }) => ({ screen, version: next(screen) }));
    for (const { screen, version } of [...(turn?.drawings ?? []), ...redesigns]) {
      const file = this.write(versionPath(SLUG, screen, version), designPage(screen, version));
      // The time a version shows is the time of its file.
      this.clock = this.made ? Date.now() : this.clock + 4 * MIN;
      utimesSync(file, this.clock / 1000, this.clock / 1000);
    }
    this.step.drawn(this.run);
    if (this.step.isDone(this.run)) this.goOn();
    else this.pause(LOOK_AT_DESIGN);
  }

  private built() {
    this.md = this.md.replace(/- \[ \] (.+?)(?: \(in progress: build\))?$/gm, '- [x] $1');
    this.set(this.progress());
    for (const { file } of pictures().before) cpSync(path.join(FIXTURES, file), path.join(CWD, designDir(SLUG), file));
    // The build added a screen nobody designed.
    this.compare.found(this.run, [{ name: 'Undo dialog', change: 'new' }], this.md);
    if (!this.compare.due(this.run, this.md).length) return this.finish();
    this.compare.brief(this.run, this.md);
    this.start({ phase: 'compare', why: COMPARING });
  }

  private compared() {
    const again = specTasks(this.md).some((t) => t.text.includes('match its design'));
    const { approved, compare } = this.step.state(this.run);
    const screens = (compare?.asked ?? []).map((id) => {
      const { differences = [], problem } = FOUND[id] ?? {};
      const own = pictures().built.filter((p) => p.id === id);
      const dir = path.join(CWD, builtDir(SLUG));
      for (const { file } of own) cpSync(path.join(FIXTURES, file), path.join(dir, file));
      return { id, pictures: own, differences: again || !approved[id] ? [] : differences, problem };
    });
    this.write(comparePath(SLUG), JSON.stringify({ screens }));
    this.compare.read(this.run);
    if (this.compare.waits(this.run)) this.pause(LOOK_AT_BUILT);
    else this.finish();
  }

  private approve(screen: string, version: number) {
    this.acts.act({ op: 'approve', screen, version });
  }

  private send(screen: string, version: number, text: string, notes?: DesignNote[]) {
    this.acts.act({ op: 'send', screen, version, text, ...(notes && { notes }) });
  }
}
