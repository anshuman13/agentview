import { afterAll, afterEach, describe, expect, test, vi } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatRun } from '../../../../../shared/protocol.js';
import { parseBuild } from '../../../../../shared/build/build.js';
import { stubQuery, type Script } from '../../../../../scripts/stub/claude.js';
import { designFile, designView } from '../design/designFiles.js';

// Builds on the scripted Claude: the server's real chat, driver and build loop, without the tasks.
const scripts = new Map<string, Script>();
const sdk = { ...(await import('@anthropic-ai/claude-agent-sdk')) };
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  ...sdk,
  query: (q: Parameters<typeof stubQuery>[1]) => {
    const script = scripts.get(q.options.cwd);
    if (!script) throw new Error(`No test build in ${q.options.cwd}`);
    return stubQuery(script, q);
  },
}));
afterAll(() => void vi.mock('@anthropic-ai/claude-agent-sdk', () => sdk));
const { claudeSession } = await import('../../../agent/claude/testSession.js');

// The temp settings folder of the tests, with an account that looks signed in.
const signIn = path.join(process.env.CLAUDE_CONFIG_DIR ?? '', '.claude.json');
mkdirSync(path.dirname(signIn), { recursive: true });
writeFileSync(signIn, JSON.stringify({ oauthAccount: {} }));
afterAll(() => rmSync(signIn, { force: true }));

const SPEC = '.mekk/specs/memory.md';
const DIR = '.mekk/designs/memory';
const screen = (id: string, name: string, change: string) => ({ id, name, app: 'desktop', change, why: 'more room' });
const list = (...screens: object[]) => JSON.stringify({ title: 'Memory page', screens });
const MEMORY = screen('memory', 'Memory', 'new');
const HUB = screen('hub', 'Hub', 'layout');
const specs = (briefs: string[]) => briefs.filter((t) => t.startsWith('The design is approved'));

const open: { close(): void }[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const s of open.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function build(design: Partial<NonNullable<Script['design']>>, line = '/build Add a memory page') {
  const cwd = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'build-design-')));
  dirs.push(cwd);
  const plan = { slug: 'memory', lists: [], screens: 'Memory (design v2)', briefs: [], ...design };
  scripts.set(cwd, { spec: SPEC, seconds: {}, marks: [], thinkMs: 5, design: plan });
  const chat = claudeSession(cwd);
  open.push(chat);
  const args = parseBuild(line);
  if (!args) throw new Error(`Not a build: ${line}`);
  chat.build.start(line, args);
  const run = () => chat.runs.list().at(-1) as ChatRun;
  const view = () => {
    const v = designView(cwd, run());
    if (!v) throw new Error('No design');
    return v;
  };
  const said = () => chat.state.events.flatMap((e) => (e.kind === 'system' ? [e.text] : []));
  const file = (rel: string) => readFileSync(path.join(cwd, rel), 'utf8');
  return { chat, cwd, run, view, said, file, briefs: plan.briefs };
}

async function until(what: string, done: () => boolean) {
  for (let i = 0; i < 800; i++) {
    if (done()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`Waited for ${what}`);
}
const waits = ({ chat, run }: Pick<ReturnType<typeof build>, 'chat' | 'run'>, why: string) =>
  until(`"${why}", not "${run()?.why}"`, () => run().why === why && !chat.state.session.running);

const CHOOSE = 'Choose how to start: design first';
const LOOK = 'Look at the design';
const APPROVE = 'Approve the spec: Build all';

describe('a build with a new page', () => {
  test('goes through two versions to its spec', async () => {
    const b = build({ lists: [list(MEMORY)], draws: [true, 'new'] });
    await waits(b, CHOOSE);
    expect(b.run()).toMatchObject({ needsYou: true, design: { slug: 'memory', path: 'design' } });
    expect(b.view()).toMatchObject({ step: 'choose', reason: '1 new screen' });
    b.chat.build.designActs.act({ op: 'path', path: 'design' });
    await waits(b, LOOK);
    expect(b.run().needsYou).toBe(true);
    const at = { screen: 'memory', version: 1 };
    const note = { state: 'empty' as const, x: 50, y: 20, under: 'Add memory', text: 'Too small' };
    b.chat.build.designActs.act({ op: 'notes', ...at, notes: [note] });
    expect(b.view().screens[0].notes).toEqual([{ version: 1, notes: [note] }]);
    void b.chat.prompt('Iterate');
    await waits(b, LOOK);
    const brief = b.briefs.at(-1);
    expect(brief).toContain(`${DIR}/memory.v1.html: Memory`);
    expect(brief).toContain(`redesign goes in ${DIR}/memory.v2.html.`);
    expect(brief).toContain('My message: Iterate');
    expect(brief).toContain('Too small');
    expect(b.view()).toMatchObject({ step: 'design', shown: { screen: 'memory', version: 2 } });
    expect(b.view().screens[0]).toMatchObject({ notes: [], versions: [{ version: 1 }, { version: 2 }] });
    b.chat.build.designActs.act({ op: 'approve', screen: 'memory', version: 2 });
    await waits(b, APPROVE);
    expect(b.briefs.at(-1)).toContain(`- Memory: ${DIR}/memory.v2.html`);
    expect(b.file(SPEC)).toContain(`Design: ${DIR}`);
    expect(b.view()).toMatchObject({ step: 'spec', screens: [{ approved: 2 }] });
    // Build all still offers the design step.
    b.chat.build.designActs.act({ op: 'path', path: 'design' });
    expect(b.run()).toMatchObject({ phase: 'design', why: LOOK });
    expect(b.run().spec).toBeUndefined();
    // A build of that spec knows its design.
    b.chat.build.control('stop');
    b.chat.build.start('', { auto: false, until: null, spec: SPEC, request: '' });
    await until('its task', () => b.run().clearing === true);
    expect(b.run().design).toMatchObject({ slug: 'memory', path: 'design' });
  });

  test('a change updates the same version and takes its approval back', async () => {
    const b = build({ lists: [list(MEMORY, HUB)] });
    await waits(b, CHOOSE);
    b.chat.build.control('resume');
    await waits(b, LOOK);
    const first = b.file(`${DIR}/memory.v1.html`);
    const { at } = b.view().screens[0].versions[0];
    b.chat.build.designActs.act({ op: 'approve', screen: 'memory', version: 1 });
    expect(b.run().why).toBe(LOOK);
    expect(b.view().shown).toEqual({ screen: 'hub', version: 1 });
    rmSync(path.join(b.cwd, `${DIR}/hub.v1.html`));
    b.chat.build.designActs.act({ op: 'send', screen: 'memory', version: 1, text: 'Wider' });
    expect(b.view().drawing).toBeUndefined();
    await waits(b, LOOK);
    expect(b.file(`${DIR}/memory.v1.html`)).not.toBe(first);
    expect(b.view().screens[0].versions).toMatchObject([{ version: 1, summary: 'Change 1' }]);
    expect(b.view().screens[0].versions[0].at).toBeGreaterThan(at);
    expect(b.view().screens[0].approved).toBeUndefined();
    expect(b.said()).toContain('Memory changed after you approved it, so it needs your approval again');
    // A version that was removed still comes back.
    expect(existsSync(path.join(b.cwd, `${DIR}/hub.v1.html`))).toBe(true);
    expect(b.said().join()).toContain('Put back Hub version 1');
  });

  test('a turn of another step cannot change a version', async () => {
    const b = build({ lists: [list(MEMORY)] });
    await waits(b, CHOOSE);
    b.chat.build.control('resume');
    await waits(b, LOOK);
    const first = b.file(`${DIR}/memory.v1.html`);
    b.chat.build.designActs.act({ op: 'approve', screen: 'memory', version: 1 });
    writeFileSync(path.join(b.cwd, `${DIR}/memory.v1.html`), 'changed');
    await waits(b, APPROVE);
    expect(b.file(`${DIR}/memory.v1.html`)).toBe(first);
    expect(b.view().screens[0].approved).toBe(1);
  });

  test('a question draws nothing and keeps the approval', async () => {
    const b = build({ lists: [list(MEMORY, HUB)], draws: [true, false] });
    await waits(b, CHOOSE);
    b.chat.build.control('resume');
    await waits(b, LOOK);
    b.chat.build.designActs.act({ op: 'approve', screen: 'memory', version: 1 });
    b.chat.build.designActs.act({ op: 'show', screen: 'memory', version: 1 });
    void b.chat.prompt('What is on the left?');
    await until('the turn', () => b.chat.state.session.running);
    expect(b.view().drawing).toBeUndefined();
    await waits(b, LOOK);
    expect(b.view().screens[0]).toMatchObject({ approved: 1, versions: [{ version: 1 }] });
  });

  test('a screen counts as drawn from the first change to its file', async () => {
    const b = build({ lists: [list(MEMORY)], draws: [true, false] });
    await waits(b, CHOOSE);
    b.chat.build.control('resume');
    await waits(b, LOOK);
    const shown = designFile(b.cwd, 'memory', 'memory.v1.html');
    void b.chat.prompt('Wider');
    await until('the turn', () => b.chat.state.session.running);
    writeFileSync(path.join(b.cwd, `${DIR}/memory.v1.html`), '<html>half');
    await b.chat.build.specChanged();
    expect(b.view().drawing).toEqual([{ screen: 'memory', version: 1 }]);
    // The apps get the finished version until the turn ends.
    expect(designFile(b.cwd, 'memory', 'memory.v1.html')).toEqual(shown);
    await b.chat.stop();
    await waits(b, 'Paused by you');
    expect(b.file(`${DIR}/memory.v1.html`)).not.toContain('half');
  });

  test('a message during a turn is about the version it draws', async () => {
    const b = build({ lists: [list(MEMORY)] });
    await waits(b, CHOOSE);
    b.chat.build.control('resume');
    await until('the first turn', () => b.chat.state.session.running);
    void b.chat.queueNext('Wider');
    await until('the change', () => b.view().screens[0].versions[0]?.summary === 'Change 1');
    await waits(b, LOOK);
    expect(b.briefs.at(-1)).toContain('- .mekk/designs/memory/memory.v1.html: Memory');
  });

  test('the last approval during a compact starts the spec once, after it', async () => {
    const b = build({ lists: [list(MEMORY)] });
    await waits(b, CHOOSE);
    b.chat.build.control('resume');
    await waits(b, LOOK);
    b.chat.compact();
    expect(b.chat.state.session.running).toBe(true);
    b.chat.build.designActs.act({ op: 'approve', screen: 'memory', version: 1 });
    b.chat.build.designActs.act({ op: 'approve', screen: 'memory', version: 1 });
    expect(specs(b.briefs)).toEqual([]);
    await waits(b, APPROVE);
    expect(specs(b.briefs)).toHaveLength(1);
  });

  test('the spec also starts after a compact that ends without a result', async () => {
    const b = build({ lists: [list(MEMORY)] });
    await waits(b, CHOOSE);
    b.chat.build.control('resume');
    await waits(b, LOOK);
    b.chat.turnStarted('Compacting');
    b.chat.build.designActs.act({ op: 'approve', screen: 'memory', version: 1 });
    b.chat.turnEnded();
    await waits(b, APPROVE);
    expect(specs(b.briefs)).toHaveLength(1);
  });

  test('the spec starts once when the turn before the approved one also just ended', async () => {
    const b = build({ lists: [list(MEMORY)] });
    await waits(b, CHOOSE);
    b.chat.build.control('resume');
    await waits(b, LOOK);
    b.chat.build.idle();
    b.chat.turnStarted('Compacting');
    b.chat.build.designActs.act({ op: 'approve', screen: 'memory', version: 1 });
    b.chat.turnEnded();
    await waits(b, APPROVE);
    expect(specs(b.briefs)).toHaveLength(1);
  });

  test('a finished version is approved during a turn, but not on the screen it draws', async () => {
    const b = build({ lists: [list(MEMORY, HUB)], draws: [true, false, false] });
    await waits(b, CHOOSE);
    b.chat.build.control('resume');
    await until('the first turn', () => b.chat.state.session.running);
    const { designActs } = b.chat.build;
    expect(() => designActs.act({ op: 'approve', screen: 'memory', version: 1 })).toThrow();
    await waits(b, LOOK);
    designActs.act({ op: 'show', screen: 'memory', version: 1 });
    void b.chat.prompt('What is on the left?');
    await until('the turn', () => b.chat.state.session.running);
    writeFileSync(path.join(b.cwd, `${DIR}/memory.v2.html`), '<html></html>');
    expect(() => designActs.act({ op: 'approve', screen: 'memory', version: 1 })).toThrow('Memory is being drawn');
    expect(designActs.typedApproval('Approve Memory')).toBe(true);
    expect(b.said().at(-1)).toContain('Memory is being drawn');
    expect(designActs.typedApproval('Approve Hub')).toBe(true);
    expect(b.view().screens[1].approved).toBe(1);
    await waits(b, LOOK);
    expect(specs(b.briefs)).toEqual([]);
  });

  test('the last approval during a drawing turn starts the spec once, after it', async () => {
    const b = build({ lists: [list(MEMORY, HUB)], draws: [true, false] });
    await waits(b, CHOOSE);
    b.chat.build.control('resume');
    await waits(b, LOOK);
    const { designActs } = b.chat.build;
    designActs.act({ op: 'approve', screen: 'memory', version: 1 });
    designActs.act({ op: 'show', screen: 'memory', version: 1 });
    void b.chat.prompt('What is on the left?');
    await until('the turn', () => b.chat.state.session.running);
    designActs.typedApproval('Approve Hub');
    expect(specs(b.briefs)).toEqual([]);
    await waits(b, APPROVE);
    expect(specs(b.briefs)).toHaveLength(1);
  });

  test('a stopped drawing keeps its request, and an approval drops it', async () => {
    const b = build({ lists: [list(MEMORY)] });
    await waits(b, CHOOSE);
    b.chat.build.control('resume');
    await waits(b, LOOK);
    void b.chat.prompt('Wider');
    await until('the turn', () => b.chat.state.session.running);
    await b.chat.stop();
    await waits(b, 'Paused by you');
    expect(b.view().drawing).toBeUndefined();
    b.chat.build.control('resume');
    await waits(b, LOOK);
    expect(b.briefs.at(-1)).toContain('My message: Wider');
    const { versions } = b.view().screens[0];
    expect(versions).toMatchObject([{ version: 1, summary: expect.stringContaining('Change') }]);
    void b.chat.prompt('Now blue');
    await until('the turn', () => b.chat.state.session.running);
    await b.chat.stop();
    await waits(b, 'Paused by you');
    expect(b.chat.build.designActs.typedApproval('approve memory')).toBe(true);
    await waits(b, APPROVE);
    expect(b.view().screens).toMatchObject([{ approved: 1, versions }]);
  });
});

test('a build with no new screen goes straight to its spec', async () => {
  const b = build({ lists: [list(screen('usage', 'Usage', 'small'))], screens: 'Usage (small)' });
  await waits(b, APPROVE);
  expect(b.said()).toContain('No design step: only small changes');
  expect(b.briefs).toHaveLength(1);
  expect(b.run()).toMatchObject({ spec: SPEC, design: { path: 'picture' } });
});

test('a broken list is asked for once more, then waits with no path', async () => {
  const b = build({ lists: ['{', '{ "title": "x" }'] });
  await waits(b, CHOOSE);
  expect(b.briefs).toHaveLength(2);
  expect(b.briefs[1]).toContain('is not valid JSON');
  expect(b.view()).toMatchObject({ path: null, reason: 'The list of screens could not be read' });
  // Nothing is picked, so Resume does not go on as if no design was needed.
  b.chat.build.control('resume');
  expect(b.run().why).toBe(CHOOSE);
  b.chat.build.designActs.act({ op: 'path', path: 'none' });
  await waits(b, APPROVE);
});

test('a spec that adds a screen without a design waits with the choice', async () => {
  const b = build({ lists: [list()], screens: 'Archive, Usage (small)' });
  await waits(b, CHOOSE);
  expect(b.run().design?.path).toBe('design');
  expect(b.view().reason).toContain('Archive');
  b.chat.build.designActs.act({ op: 'path', path: 'none' });
  expect(b.run()).toMatchObject({ why: APPROVE, spec: SPEC });
});

test('a build with auto draws twice and never waits', async () => {
  const b = build({ lists: [list(MEMORY)] }, '/build auto Add a memory page');
  const whys = new Set<string>();
  await until('its tasks', () => {
    if (b.run().state === 'paused') whys.add(b.run().why);
    return b.run().phase === 'task';
  });
  expect([...whys]).toEqual([]);
  expect(b.briefs[2]).toContain('Nobody looks at this design before the build');
  expect(b.view().screens[0]).toMatchObject({ approved: 2, unseen: true, versions: [{}, {}] });
  const part = '.mekk/specs/memory.tasks/1.md';
  await until('the file of its task', () => existsSync(path.join(b.cwd, part)) && b.file(part).length > 0);
  expect(b.file(part)).toContain(`- Memory: ${DIR}/memory.v2.html`);
});

test('a build with auto goes on to its spec when a version is never drawn', async () => {
  const b = build({ lists: [list(MEMORY)], draws: Array(50).fill(false) }, '/build auto Add a memory page');
  await until('its tasks', () => b.run().phase === 'task');
  const drew = b.briefs.filter((t) => t.startsWith('Build run, design step'));
  // Two rounds, and two more because the spec names a screen without a design.
  expect(drew).toHaveLength(4);
  expect(drew.join()).not.toContain('Nobody looks at this design before the build');
  expect(b.view().screens[0]).toMatchObject({ unseen: true, versions: [] });
  expect(b.view().screens[0].approved).toBeUndefined();
});

test('a build with auto draws a missing version again and approves it', async () => {
  const b = build({ lists: [list(MEMORY)], draws: [false, true] }, '/build auto Add a memory page');
  await until('its tasks', () => b.run().phase === 'task');
  expect(b.view().screens[0]).toMatchObject({ approved: 1, unseen: true, versions: [{ version: 1 }] });
});

test('a restart in the middle keeps versions, approvals, notes and the open turn', async () => {
  const b = build({ lists: [list(MEMORY, screen('hub', 'Hub', 'layout'))] });
  await waits(b, CHOOSE);
  b.chat.build.control('resume');
  await waits(b, LOOK);
  b.chat.build.designActs.act({ op: 'approve', screen: 'hub', version: 1 });
  const note = { state: 'filled' as const, x: 1, y: 2, under: '', text: 'Wider' };
  b.chat.build.designActs.act({ op: 'notes', screen: 'memory', version: 1, notes: [note] });
  void b.chat.prompt('Iterate');
  await until('the turn', () => b.chat.state.session.running);
  // The host ends mid-turn: the next one reads the saved run and the files.
  const saved = structuredClone(b.run());
  b.chat.close();
  const chat = claudeSession(b.cwd);
  open.push(chat);
  const id = chat.runs.start({ ...saved, chatId: chat.id });
  chat.runs.update(id, { design: saved.design });
  const run = () => chat.runs.get(id) as ChatRun;
  chat.resumeStopped({ midTurn: true, tasks: [] });
  chat.build.kick();
  await waits({ chat, run }, LOOK);
  const again = b.briefs.at(-1);
  expect(again).toContain('My message: Iterate');
  expect(again).toContain('Wider');
  expect(designView(b.cwd, run())?.screens).toMatchObject([
    { id: 'memory', versions: [{ version: 1, summary: 'Change 1' }], notes: [] },
    { id: 'hub', approved: 1 },
  ]);
  chat.build.designActs.act({ op: 'approve', screen: 'memory', version: 1 });
  await waits({ chat, run }, APPROVE);
});
