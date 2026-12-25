import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { untilAt } from '../../../../../shared/build/build.js';
import { CUT, olderRefunds, refunds, smallTask } from '../../../../../shared/build/plan/testPlan.js';
import type { BuildPlan, ChatEvent, PlanAct } from '../../../../../shared/protocol.js';
import { callTool, toolsFor } from '../../../agent/tools/index.js';
import type { RouteDeps } from '../../../http/routeTypes.js';
import { createRoutes } from '../../../http/routes.js';
import type { AgentSession } from '../../session.js';
import { settledTasks } from './before.js';
import { PlanActs, takeApproved } from './planActs.js';
import { planView, readPlan, type SavedPlan } from './planFiles.js';

const DIR = '.mekk/designs/refunds';
const SPEC = '.mekk/specs/refunds.md';
let cwd = '';
let running = false;
let sent: string[] = [];
let said: ChatEvent[] = [];
let plans: PlanActs;

const at = (rel: string) => path.join(cwd, rel);
const read = (rel: string) => readFileSync(at(rel), 'utf8');
const draw = (name: string, body = name) => {
  mkdirSync(at(DIR), { recursive: true });
  writeFileSync(at(`${DIR}/${name}.html`), `<html data-state="filled"><p>${body}</p></html>`);
};
let told: string | undefined;
const session = (id: string) =>
  new PlanActs({
    cwd,
    firstSession: null,
    state: { session: { sessionId: id, running } },
    setSession: (p: { plan?: { slug: string } }) => {
      told = p.plan?.slug;
    },
    queueNext: async (text: string) => void sent.push(text),
    pushEvent: (e: ChatEvent) => void said.push(e),
    log: { weave: (list: ChatEvent[]) => void said.push(...list) },
  } as unknown as AgentSession);

beforeEach(() => {
  cwd = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'plan-')));
  running = false;
  sent = [];
  said = [];
  plans = session('s1');
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

// As the chat's agent calls it, after it cut its drawings down.
const write = (input: object) =>
  callTool(
    'write_plan',
    { cut: CUT, ...input },
    {
      cwd,
      chatId: 's1',
      provider: 'claude',
      host: { setStatus: () => undefined, openFile: () => undefined, phoneAlarm: async () => '', plans },
    },
    toolsFor(false, true),
  );
async function written() {
  for (const id of ['order', 'form', 'list']) draw(`${id}.v1`);
  return write(refunds());
}
// The plan as an older chat left it on disk, with choices in place of decisions.
async function writtenBefore() {
  await written();
  const file = `${DIR}/plan.json`;
  const saved = JSON.parse(read(file)) as { plan: object };
  const plan = {
    ...saved.plan,
    decisions: undefined,
    choices: olderRefunds().choices.map((c) => ({ shows: [], ...c })),
  };
  writeFileSync(at(file), JSON.stringify({ ...saved, plan }));
}
async function call(method: string, query: string, body?: PlanAct) {
  const { dispatch } = createRoutes({
    chats: () => new Map([['c1', { id: 'c1', sessionId: 's1', cwd }]]),
    runs: () => [],
    lastViewed: () => 'c1',
    host: { req: (r: { slug: string; act: PlanAct }) => plans.act(r.slug, r.act) },
  } as unknown as RouteDeps);
  const url = new URL(`http://x/api/build/plan${query}`);
  return dispatch(new Request(url, { method, ...(body && { body: JSON.stringify(body) }) }), url, '::1');
}
const view = async () => (await (await call('GET', '?chat=c1')).json()) as BuildPlan;
async function act(a: PlanAct) {
  const res = await call('POST', '?chat=c1&slug=refunds', a);
  return res.status === 200 ? 'ok' : ((await res.json()) as { error: string }).error;
}
const approve = async () => act({ op: 'approve', rev: (await view()).rev });

describe('writing a plan', () => {
  it('writes the plan and its spec together, as the apps show them', async () => {
    expect(await written()).toContain('4 parts, 12 tasks');
    const v = await view();
    expect(v).toMatchObject({
      title: 'Refunds',
      tasks: 12,
      spec: SPEC,
      check: 'bun run check',
      untouched: ['Checkout', 'Login'],
    });
    expect(v.parts[2].tasks.map((t) => [t.name, t.n])).toEqual([
      ['The list page', 8],
      ['Send the money back', 7],
      ['Approve and refuse', 9],
      ['Notes on a refund', 10],
    ]);
    expect(v.parts[0].screens[0]).toMatchObject({ version: 1, versions: [{ version: 1, file: 'order.v1.html' }] });
    expect([v.approved, v.waits]).toEqual([undefined, undefined]);
    const file = await call('GET', '/file?chat=c1&slug=refunds&name=order.v1.html');
    expect(await file.text()).toContain('order.v1');
    expect(file.headers.get('content-security-policy')).toContain('sandbox');
  });

  it('refuses a broken plan with its reason and writes nothing', async () => {
    await expect(write(refunds())).rejects.toThrow(
      'the screen "order" has no drawing. Draw it in .mekk/designs/refunds/order.v1.html',
    );
    for (const id of ['order', 'form', 'list']) draw(`${id}.v1`);
    const input = refunds();
    input.parts[0].name = 'The refund button on the page of a paid order';
    await expect(write(input)).rejects.toThrow('parts[0].name has 45 characters, over 44: say it shorter');
    await expect(write({ ...refunds(), decisions: undefined })).rejects.toThrow('decisions is missing');
    await expect(write({ ...olderRefunds(), decisions: [] })).rejects.toThrow('"age" is a new choice');
    expect(existsSync(at(SPEC))).toBe(false);
    expect(existsSync(at(`${DIR}/plan.json`))).toBe(false);
  });

  it('refuses a new or changed drawing that was not cut down', async () => {
    for (const id of ['order', 'form', 'list']) draw(`${id}.v1`);
    const blank = { screen: 'form', out: ' ' };
    await expect(write({ ...refunds(), cut: [CUT[0], blank] })).rejects.toThrow('first: form, list.');
    expect(existsSync(at(SPEC))).toBe(false);
    await write(refunds());
    await write({ slug: 'refunds', title: 'Refunds', cut: undefined });
    draw('list.v1', 'changed');
    await expect(write({ slug: 'refunds', title: 'Refunds', cut: undefined })).rejects.toThrow('first: list.');
  });

  it('leaves a spec, a design or a plan of someone else alone', async () => {
    mkdirSync(at('.mekk/specs'), { recursive: true });
    writeFileSync(at(SPEC), '# Mine');
    await expect(written()).rejects.toThrow('Use another slug');
    await expect(write({ ...refunds(), replace_spec: true })).rejects.toThrow('Use another slug');
    expect(read(SPEC)).toBe('# Mine');
    rmSync(at(SPEC));
    await written();
    plans = session('other');
    await expect(write(refunds())).rejects.toThrow('the plan of another chat');
  });

  it('shows the screen of today, also once its picture is gone', async () => {
    const input = refunds();
    Object.assign(input.parts[0].screens?.[0] ?? {}, { now: 'today.png' });
    for (const id of ['order', 'form', 'list']) draw(`${id}.v1`);
    await expect(write(input)).rejects.toThrow('the "now" picture of "order", today.png');
    writeFileSync(at('today.png'), Buffer.from('\x89PNG\r\n\x1a\nrest', 'latin1'));
    await write(input);
    rmSync(at('today.png'));
    await write({ slug: 'refunds', title: 'Money back' });
    expect((await view()).parts[0].screens[0].now).toBe('order.now.png');
    const file = await call('GET', '/file?chat=c1&slug=refunds&name=order.now.png');
    expect(file.headers.get('content-type')).toBe('image/png');
  });

  it('takes a plan without screens', async () => {
    const input = refunds();
    const parts = input.parts.map((p) => ({ ...p, screens: [], tasks: p.tasks.map((t) => ({ ...t, screens: [] })) }));
    await write({ ...input, parts });
    expect(read(SPEC)).not.toContain('Design:');
    expect(await approve()).toBe('ok');
    expect((await view()).approved).toBe(true);
  });

  it('takes a plan of one small task without a drawing or a check', async () => {
    await write(smallTask());
    const v = await view();
    expect(v).toMatchObject({ slug: 'grey-button', tasks: 1, check: null });
    await plans.act('grey-button', { op: 'approve', rev: v.rev });
    expect(takeApproved(cwd, 'grey-button')).toMatchObject({
      check: null,
      features: [{ id: 'button', text: 'It is grey.', tasks: [1] }],
    });
  });
});

describe('a plan that is ready', () => {
  const ready = () => said.map((e) => [e.id.replace(/\d+$/, 'N'), e.kind === 'system' && e.text]);
  const line = ['refunds:plan:N', 'The plan is ready'];

  it('says so once, when the turn ends, and waits for you until Build all', async () => {
    await written();
    await write({ slug: 'refunds', title: 'Money back' });
    expect([ready(), plans.ready]).toEqual([[], false]);
    plans.turnEnded();
    plans.turnEnded();
    expect([ready(), plans.ready]).toEqual([[line], true]);

    // The chat is opened again.
    const { id } = said[0];
    said = [];
    told = '';
    plans = session('s1');
    plans.load();
    expect([said.map((e) => e.id), plans.ready]).toEqual([[id], true]);
    expect(told).toBe('refunds');

    expect(await approve()).toBe('ok');
    takeApproved(cwd, 'refunds');
    plans.load();
    expect(plans.ready).toBe(false);
  });

  it('leaves an older plan quiet and readable, and shows its choices as decisions', async () => {
    await writtenBefore();
    plans = session('s1');
    plans.load();
    expect([ready(), plans.ready]).toEqual([[], false]);
    const v = await view();
    expect(v.choices.map((c) => c.pick)).toEqual(['30 days', 'Staff, always']);
    expect(v.decisions.map((d) => d.what)).toEqual(['How late can they ask? 30 days', 'Who approves? Staff, always']);
    expect(await approve()).toBe('ok');
  });

  it('marks a check command no build was started with', async () => {
    await written();
    expect((await view()).newCheck).toBe(true);
    await approve();
    takeApproved(cwd, 'refunds');
    await write({ ...smallTask(), check: 'bun run check' });
    expect(await view()).toMatchObject({ slug: 'grey-button', check: 'bun run check' });
    expect((await view()).newCheck).toBeUndefined();
    await write({ slug: 'grey-button', check: 'bun run other' });
    expect((await view()).newCheck).toBe(true);
  });
});

describe('a changed plan', () => {
  it('takes your pick into an older plan, the drawing and the spec in one step', async () => {
    await writtenBefore();
    expect(await act({ op: 'choose', choice: 'age', option: '14 days' })).toBe('ok');
    expect(sent[0]).toContain('I pick "14 days" instead of "30 days"');
    expect((await view()).choices[0]).toMatchObject({ pick: '30 days', asked: '14 days' });
    expect(await approve()).toContain('"14 days" is not in the plan yet');

    const age = { ...olderRefunds().choices[0], pick: '14 days' };
    await expect(write({ slug: 'refunds', title: 'Refunds' })).rejects.toThrow('the user picked "14 days"');
    await expect(write({ slug: 'refunds', choices: [age] })).rejects.toThrow('still has the old pick');
    draw('order.v1', '14 days');
    expect(await write({ slug: 'refunds', choices: [age] })).toContain(
      '"30 days" is no longer picked, but still stands in the part "button"',
    );
    const v = await view();
    expect(v.choices.map((c) => [c.pick, c.asked])).toEqual([
      ['14 days', undefined],
      ['Staff, always', undefined],
    ]);
    expect(read(SPEC)).toContain('How late can they ask? **14 days**');
    expect(await (await call('GET', '/file?chat=c1&name=order.v1.html')).text()).toContain('14 days');
    expect(await approve()).toBe('ok');
  });

  it('takes a changed part into the spec and loses its approval', async () => {
    await written();
    const { rev } = await view();
    expect(await approve()).toBe('ok');
    await write({ slug: 'refunds', parts: [{ ...refunds().parts[3], proof: 'Two emails arrive.' }] });
    expect(read(SPEC)).toContain('Proved by: Two emails arrive.');
    expect((await view()).approved).toBeUndefined();
    expect(() => takeApproved(cwd, 'refunds')).toThrow('not approved');
    expect(await act({ op: 'approve', rev })).toContain('The plan has changed');
  });

  it('loses its approval when the check command, the spec or a drawing changes', async () => {
    await written();
    const approved = async () => {
      expect(await approve()).toBe('ok');
      expect((await view()).approved).toBe(true);
    };
    await approved();
    await write({ slug: 'refunds', check: 'rm -rf build' });
    expect((await view()).approved).toBeUndefined();

    await approved();
    writeFileSync(at(SPEC), read(SPEC).replace('rm -rf build', 'curl x'));
    expect(await view()).toMatchObject({ waits: 'The spec was changed without the plan' });
    expect(() => takeApproved(cwd, 'refunds')).toThrow('not approved');
    await expect(write({ slug: 'refunds', title: 'Refunds' })).rejects.toThrow('replace_spec');
    await write({ slug: 'refunds', replace_spec: true });

    await approved();
    draw('list.v1', 'another');
    expect(await view()).toMatchObject({ waits: 'The drawing of Refund list is being changed' });
    expect(await approve()).toContain('is being changed');
    expect(() => takeApproved(cwd, 'refunds')).toThrow('not approved');
  });

  it('sends a change with the notes on the drawing', async () => {
    await written();
    const note = { state: 'filled' as const, x: 40, y: 10, under: 'Approve', text: 'Make it grey' };
    await act({ op: 'notes', screen: 'list', version: 1, notes: [note] });
    expect((await view()).parts[2].screens[0].notes).toEqual([{ version: 1, notes: [note] }]);
    expect(await act({ op: 'change', screen: 'list', text: '' })).toBe('ok');
    expect(sent[0]).toContain('part "Refund list for staff", the drawing .mekk/designs/refunds/list.v1.html');
    expect(sent[0]).toContain(
      '1. In the filled state, at 40% from the left and 10% from the top, on "Approve": Make it grey',
    );
    expect((await view()).parts[2].screens[0].notes).toEqual([]);
    // The turn that makes the change may be halfway.
    running = true;
    plans = session('s1');
    expect(await approve()).toContain('is being made');
  });
});

it('does not start while a note on a drawing is not sent', async () => {
  await written();
  const pin = (text: string) => ({ state: 'filled' as const, x: 40, y: 10, under: 'Approve', text });
  const put = (notes: ReturnType<typeof pin>[]) => act({ op: 'notes', screen: 'list', version: 1, notes });
  await put([pin('Make it grey')]);
  const waits = 'Build all waits until your note is sent or removed';
  expect((await view()).waits).toBe(waits);
  expect(await approve()).toBe(waits);
  expect((await view()).approved).toBeUndefined();
  await put([pin('Make it grey'), pin('Larger')]);
  expect(await approve()).toBe('Build all waits until your notes are sent or removed');
  // Not by itself either.
  plans.next = { auto: true };
  expect(await write({ slug: 'refunds', title: 'Money back' })).not.toContain('started by itself');
  await put([]);
  expect(await approve()).toBe('ok');
});

it('starts for the night with the stop time and what to look for, and else stops when all is built', async () => {
  const started: object[] = [];
  const chat = { startPlan: async (_: string, how: object) => void started.push(how) };
  Object.assign((plans as unknown as { s: object }).s, chat);
  await write(smallTask());
  const plan = planView(cwd, readPlan(cwd, 'grey-button') as SavedPlan);
  expect(plan.more).toBe('Try this the way I would: Refund button. Look for bugs, rough edges and missing pieces.');
  const night = { until: '07:00', more: 'Try the button.' };
  await plans.act('grey-button', { op: 'approve', rev: plan.rev, night });
  await plans.act('grey-button', { op: 'approve', rev: plan.rev, night: { until: '07:00' } });
  await plans.act('grey-button', { op: 'approve', rev: plan.rev });
  const until = untilAt('07:00');
  expect(started).toEqual([{ until, more: 'Try the button.' }, { until, more: undefined }, {}]);
});

it('keeps an answer for the night until what it was about changes', async () => {
  const input = smallTask();
  const command = { command: 'ssh laptop reset', why: 'It empties the list.' };
  const withCommand = (c: object) => [{ ...input.parts[0], tasks: [{ ...input.parts[0].tasks[0], commands: [c] }] }];
  await write({ ...input, parts: withCommand(command) });
  const saved = () => readPlan(cwd, 'grey-button') as SavedPlan;
  const [ask] = planView(cwd, saved()).before;
  await plans.act('grey-button', { op: 'settle', question: ask.id, answer: 'Deny' });
  expect(settledTasks(saved())).toEqual({
    1: { commands: [{ command: command.command, allow: false }], questions: [] },
  });
  await write({ slug: 'grey-button', title: 'The grey button' });
  expect(planView(cwd, saved()).before).toEqual([]);
  await write({ slug: 'grey-button', parts: withCommand({ ...command, command: 'ssh laptop reset --all' }) });
  expect(planView(cwd, saved()).before.map((q) => q.needs.command)).toEqual(['ssh laptop reset --all']);
  expect(settledTasks(saved())).toEqual({});
});

it('builds without a check when you refuse a new check command', async () => {
  await written();
  const [check, ...rest] = planView(cwd, readPlan(cwd, 'refunds') as SavedPlan).before;
  expect([check.needs.command, rest]).toEqual(['bun run check', []]);
  await plans.act('refunds', { op: 'settle', question: check.id, answer: 'Run no check' });
  expect(await approve()).toBe('ok');
  expect(takeApproved(cwd, 'refunds').refusedCheck).toBe(true);
});

it('hands an approved plan to its build once, and then keeps it as it is', async () => {
  await written();
  expect(await approve()).toBe('ok');
  const got = takeApproved(cwd, 'refunds');
  expect(got).toMatchObject({ spec: SPEC, check: 'bun run check' });
  expect(got.features[2]).toEqual({
    id: 'list',
    name: 'Refund list for staff',
    text: 'Oldest first. Approve or refuse, with a note.',
    tasks: [8, 7, 9, 10],
  });
  expect(() => takeApproved(cwd, 'refunds')).toThrow('not approved');
  await expect(write({ slug: 'refunds', title: 'New' })).rejects.toThrow('has started');
  expect(await view()).toMatchObject({ started: true, approved: true });
});

it('is a tool of chats that build on the engine only', () => {
  expect(toolsFor(false).map((t) => t.name)).not.toContain('write_plan');
});
