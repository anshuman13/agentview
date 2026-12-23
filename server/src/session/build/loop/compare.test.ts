import { afterAll, afterEach, describe, expect, test, vi } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatRun } from '../../../../../shared/protocol.js';
import { parseBuild } from '../../../../../shared/build/build.js';
import { stubQuery, type Script } from '../../../../../scripts/stub/claude.js';
import { designFile, designView } from '../design/designFiles.js';

// Whole builds on the scripted Claude, from the request to the recap.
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

const signIn = path.join(process.env.CLAUDE_CONFIG_DIR ?? '', '.claude.json');
mkdirSync(path.dirname(signIn), { recursive: true });
writeFileSync(signIn, JSON.stringify({ oauthAccount: {} }));
afterAll(() => rmSync(signIn, { force: true }));

const SPEC = '.mekk/specs/memory.md';
const LOOK = 'Look at the built screens';
const screen = (id: string, name: string, change: string) => ({ id, name, app: 'desktop', change, why: 'more room' });
const list = (...screens: object[]) => JSON.stringify({ title: 'Memory page', screens });
const MEMORY = screen('memory', 'Memory', 'new');
const HUB = screen('hub', 'Hub', 'layout');
const wide = { state: 'filled', x: 10, y: 20, text: 'The list is wider' };

const open: { close(): void }[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const s of open.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function until(what: string, done: () => boolean) {
  for (let i = 0; i < 800; i++) {
    if (done()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`Waited for ${what}`);
}

function build(design: Partial<NonNullable<Script['design']>>, line = '/build Add a memory page') {
  const cwd = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'build-compare-')));
  dirs.push(cwd);
  const plan = { slug: 'memory', lists: [list(MEMORY)], screens: 'Memory (design v1)', briefs: [], ...design };
  scripts.set(cwd, { spec: SPEC, seconds: {}, marks: [], thinkMs: 5, design: plan });
  const chat = claudeSession(cwd);
  open.push(chat);
  const args = parseBuild(line);
  if (!args) throw new Error(`Not a build: ${line}`);
  chat.build.start(line, args);
  const run = () => chat.runs.list().at(-1) as ChatRun;
  const waits = (why: string) =>
    until(`"${why}", not "${run().why}"`, () => run().why === why && !chat.state.session.running);
  const act = chat.build.designActs;
  // Approves version 1 of every screen and builds the spec.
  const toCompare = async () => {
    await waits('Choose how to start: design first');
    chat.build.control('resume');
    await waits('Look at the design');
    act.approve();
    await waits('Approve the spec: Build all');
    chat.build.control('resume');
    await waits(LOOK);
  };
  return {
    cwd,
    run,
    waits,
    toCompare,
    act,
    briefs: plan.briefs as string[],
    resume: () => chat.build.control('resume'),
    ends: () => until('the end', () => run().state === 'done'),
    screens: () => designView(cwd, run())?.screens ?? [],
    spec: () => readFileSync(path.join(cwd, SPEC), 'utf8'),
    compares: () => plan.briefs.filter((b: string) => b.startsWith('Build run: the screens are built')) as string[],
    recap: () => plan.briefs.filter((b: string) => b.startsWith('Build run finished')).at(-1) ?? '',
  };
}

describe('Compare', () => {
  test('waits for every screen, sends one back and compares only that one again', async () => {
    const b = build({ lists: [list(MEMORY, HUB)], compares: [{ memory: { differences: [wide] } }, {}] });
    await b.toCompare();
    expect(b.run()).toMatchObject({ needsYou: true, phase: 'compare' });
    expect(b.screens()).toMatchObject([
      { id: 'memory', waits: true, built: { differences: [wide] } },
      { id: 'hub', waits: true, built: { differences: [] } },
    ]);
    const [picture] = b.screens()[0].built?.pictures ?? [];
    expect(designFile(b.cwd, 'memory', picture.file)).toMatchObject({ type: 'image/png' });
    // Resume accepts nothing, and a screen without differences needs a note.
    b.resume();
    expect(b.run().why).toBe(LOOK);
    expect(() => b.act.act({ op: 'back', screen: 'hub', text: ' ' })).toThrow('Say what to change');
    b.act.act({ op: 'back', screen: 'memory', text: 'Also\n- [ ] taller' });
    expect(b.screens()[0]).toMatchObject({ back: { text: 'Also\n- [ ] taller' } });
    expect(b.run().why).toBe(LOOK);
    b.act.act({ op: 'accept', screen: 'hub' });
    expect(b.spec()).toContain('- [ ] Make the built screen Memory match its design, round 1');
    expect(b.spec()).toContain('at 10% from the left and 20% from the top of the built picture: The list is wider');
    expect(b.spec()).toContain('which goes before the design: Also - [ ] taller\n');
    expect(b.screens()[0].built).toBeUndefined();
    await b.waits(LOOK);
    expect(b.run().progress).toBe('2 of 2');
    expect(b.compares()).toHaveLength(2);
    expect(b.compares()[1]).toContain('(id memory,');
    expect(b.compares()[1]).not.toContain('(id hub,');
    expect(b.screens()).toMatchObject([{ waits: true }, { accepted: true }]);
    expect(b.act.approve()).toBeNull();
    await b.ends();
    expect(b.recap()).not.toContain('Left from Compare');
  });

  test('stops for a screen nobody designed, also when the list called it small', async () => {
    const usage = screen('usage', 'Usage', 'small');
    const b = build({
      lists: [list(usage)],
      screens: 'Usage (small)',
      check: 'Screen (new): Archive\n- **Screen (layout): `Usage`**',
    });
    await b.waits('Approve the spec: Build all');
    b.resume();
    await b.waits(LOOK);
    expect(b.briefs.find((t) => t.includes('This is the final check'))).toContain('when the screen is there: Usage.');
    expect(b.screens()).toMatchObject([
      { name: 'Usage', undesigned: true, waits: true },
      { name: 'Archive', undesigned: true, waits: true, built: { pictures: [{}, {}] } },
    ]);
    expect(b.compares()[0]).toContain('no design, states filled');
    b.act.approve();
    await b.ends();
  });

  test('a missing picture has its reason and can be accepted', async () => {
    const b = build({ compares: [{ memory: { problem: 'The app did not start' } }] });
    await b.toCompare();
    expect(b.screens()[0].built).toEqual({ pictures: [], differences: [], problem: 'The app did not start' });
    b.act.act({ op: 'accept', screen: 'memory' });
    await b.ends();
  });

  test('a result that is missing is asked for once more, then the screen says so', async () => {
    const b = build({ compares: ['', ''] });
    await b.toCompare();
    expect(b.briefs.at(-1)).toContain('there is no compare.json');
    expect(b.screens()[0]).toMatchObject({ waits: true, built: { pictures: [], problem: expect.any(String) } });
  });

  test('a build with auto sends the differences back once, then ends and lists what is left', async () => {
    const found = { memory: { differences: [wide] } };
    const b = build(
      { screens: 'Memory (design v2)', compares: [found, found, found] },
      '/build auto Add a memory page',
    );
    const whys = new Set<string>();
    await until('the end', () => {
      if (b.run().state === 'paused') whys.add(b.run().why);
      return b.run().state === 'done';
    });
    expect([...whys]).toEqual([]);
    expect(b.compares()).toHaveLength(2);
    expect(b.spec()).toContain('- [x] Make the built screen Memory match its design, round 1');
    expect(b.recap()).toContain('**Left from Compare**\n- Memory: 1 difference: The list is wider');
  });

  test('small changes get pictures from before and after, and wait for nobody', async () => {
    const b = build({ lists: [list(screen('usage', 'Usage', 'small'))], screens: 'Usage (small)' });
    await b.waits('Approve the spec: Build all');
    b.resume();
    const part = path.join(b.cwd, '.mekk/specs/memory.tasks/1.md');
    await b.ends();
    const before = path.join(b.cwd, '.mekk/designs/memory/usage.before.light.png');
    expect(readFileSync(part, 'utf8')).toContain(`- Usage: ${before} and `);
    writeFileSync(before, 'x');
    expect(b.screens()).toMatchObject([
      { beforeBuild: [{ theme: 'light', file: 'usage.before.light.png' }], built: { pictures: [{}, {}] } },
    ]);
    expect(b.screens()[0].waits).toBeUndefined();
  });

  test('a second build of the same spec compares again', async () => {
    const b = build({});
    await b.toCompare();
    b.act.approve();
    await b.ends();
    const chat = claudeSession(b.cwd);
    open.push(chat);
    chat.build.start('', { auto: false, until: null, spec: SPEC, request: '' });
    const run = () => chat.runs.list().at(-1) as ChatRun;
    await until('its Compare', () => run().why === LOOK && !chat.state.session.running);
    expect(designView(b.cwd, run())?.screens).toMatchObject([{ waits: true }]);
    // The host starts again: the answer still counts.
    const saved = structuredClone(run());
    chat.close();
    const later = claudeSession(b.cwd);
    open.push(later);
    const id = later.runs.start({ ...saved, chatId: later.id });
    // The saved run keeps its id.
    (later.runs.get(id) as ChatRun).id = saved.id;
    later.runs.update(saved.id, { design: saved.design, state: 'paused', why: LOOK });
    later.build.designActs.act({ op: 'accept', screen: 'memory' });
    await until('the end', () => later.runs.get(saved.id)?.state === 'done');
  });
});
