import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sketchLine, type CardSketch, type SketchAct } from '../../../shared/board/sketch.js';
import { waitFor } from '../../../testing.js';
import { claudeSession } from '../agent/claude/testSession.js';
import { createRoutes } from '../http/routes.js';
import type { RouteDeps } from '../http/routeTypes.js';
import * as assistant from '../integrations/assistant.js';
import { readState, writeState } from '../session/build/design/designFiles.js';
import type { AgentSession } from '../session/session.js';
import { SketchDraws } from './draw.js';
import { readDrawings, dropDrawing } from './drawings.js';

const page = (text: string) => `<html><head><meta name="design-summary" content="${text}"></head><body></body></html>`;

let repo = '';
let card: Record<string, unknown>;
let chats: AgentSession[];
let told: string[];
let draws: SketchDraws;
let spies: { mockRestore(): void }[];
const saved = new Map<string, AgentSession>();

// A chat on a Claude whose turns the test plays.
function chat() {
  const s = claudeSession(repo);
  Object.assign(s.driver, { start: () => undefined, q: { interrupt: async () => undefined, close: () => undefined } });
  vi.spyOn(s.driver, 'send').mockImplementation(() => undefined);
  chats.push(s);
  return s;
}

const file = (name: string, slug = 'refunds') => path.join(repo, '.mekk/designs', slug, name);
const draw = (name: string, text: string, slug?: string) => writeFileSync(file(name, slug), page(text));
const briefs = (s: AgentSession) =>
  (s.driver.send as ReturnType<typeof vi.fn>).mock.calls.map(([text]) => String(text));

function endTurn(s: AgentSession, { session = 's1', error = '' } = {}) {
  s.setSession({ sessionId: session });
  s.turnResult({ id: crypto.randomUUID(), ok: !error, isError: Boolean(error), text: error || 'Drawn.' });
}

function call(method: string, body?: object, query: Record<string, string> = {}) {
  const host = { notify: vi.fn(), req: (r: { card: string; act: SketchAct }) => draws.act(r.card, r.act) };
  const { dispatch } = createRoutes({ host, chats: () => new Map(), runs: () => [] } as unknown as RouteDeps);
  const url = new URL(`http://x/api/board/sketch?${new URLSearchParams(query)}`);
  const init = body && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } };
  return dispatch(new Request(url, { method, ...init }), url, '::1');
}
const order = { card: 'k1', slug: 'refunds', screen: 'order' };
const post = (body: object) => call('POST', { ...order, ...body });
const change = (text: string, more = {}) => post({ op: 'change', text, ...more });
const get = async (at = order) => (await (await call('GET', undefined, at)).json()) as CardSketch;
const versions = async () => (await get()).versions.map((v) => v.version);

beforeEach(() => {
  repo = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'board-draw-')));
  mkdirSync(path.dirname(file('x')), { recursive: true });
  draw('order.v1.html', 'first');
  writeState(repo, 'refunds', {
    run: 'plan',
    list: { title: 'Refunds', screens: [{ id: 'order', name: 'Order', app: 'phone', change: 'new', why: 'x' }] },
    listed: true,
    reason: '',
    draw: ['order'],
    versions: [{ screen: 'order', version: 1, at: 1, summary: 'first', states: ['filled'] }],
    before: {},
    approved: {},
    unseen: [],
    notes: [],
    rounds: 0,
    pictures: {},
  });
  const text = `Give the money back.\n${sketchLine('Order', 'refunds', 'order')}`;
  card = { id: 'k1', profile: 'personal', status: 'card', title: 'Refund an order', text, repo, chats: null };
  chats = [];
  told = [];
  saved.clear();
  spies = [
    vi.spyOn(assistant, 'hubRows').mockImplementation(async () => [card] as never),
    vi.spyOn(assistant, 'hubPush').mockImplementation(async ([c]) => void Object.assign(card, c.fields)),
  ];
  draws = new SketchDraws({
    open: async (id) => saved.get(id) ?? null,
    make: async () => chat(),
    live: (id) => chats.find((c) => c.id === id && !c.closed),
    bySession: (id) => saved.get(id),
    tell: (m) => m.type === 'sketch' && told.push(`${m.screen} ${m.version} ${m.state}`),
  });
});
afterEach(() => {
  for (const s of spies) s.mockRestore();
  for (const c of chats) c.close();
  for (const d of readDrawings()) dropDrawing(d);
  rmSync(repo, { recursive: true, force: true });
});

describe('a change to a sketch', () => {
  it('is drawn as the next version by a chat that the card keeps', async () => {
    const notes = [{ state: 'filled', x: 50, y: 10, under: 'Refund', text: 'Bigger' }];
    const reply = (await (await change('Show the total', { version: 1, notes })).json()) as CardSketch;
    expect(reply.drawing).toMatchObject({ state: 'drawing', version: 2, text: 'Show the total', notes });
    const [brief] = briefs(chats[0]);
    for (const part of [
      '.mekk/designs/refunds/order.v2.html',
      'order.v1.html',
      'Show the total',
      'on "Refund": Bigger',
    ])
      expect(brief).toContain(part);
    draw('order.v2.html', 'with a total');
    // The agent may not change what is there.
    draw('order.v1.html', 'spoiled');
    expect(await versions()).toEqual([1]);
    endTurn(chats[0]);
    await waitFor(() => expect(told).toEqual(['order 2 drawing', 'order 2 done']));
    const now = await get();
    expect(now.versions.at(-1)).toMatchObject({ version: 2, summary: 'with a total' });
    expect(now.drawing).toBeUndefined();
    expect(readFileSync(file('order.v1.html'), 'utf8')).toBe(page('first'));
    await waitFor(() => expect(card.chats).toBe('s1'));
  });

  it('goes to the chat the card has', async () => {
    saved.set('s0', chat());
    card.chats = 's0';
    await change('Show the total');
    expect(chats).toHaveLength(1);
    expect(briefs(chats[0])).toHaveLength(1);
  });

  it('that fails keeps what was typed, and Retry sends it again', async () => {
    await change('Show the total');
    draw('order.v2.html', 'half');
    endTurn(chats[0], { error: 'API Error: 500' });
    await waitFor(() => expect(told.at(-1)).toBe('order 2 failed'));
    expect((await get()).drawing).toMatchObject({ state: 'failed', text: 'Show the total', why: 'API Error: 500' });
    expect(existsSync(file('order.v2.html'))).toBe(false);
    await change('');
    expect(briefs(chats[0])[1]).toContain('What should change: Show the total');
    draw('order.v2.html', 'whole');
    endTurn(chats[0]);
    await waitFor(async () => expect(await versions()).toEqual([1, 2]));
    expect((await get()).drawing).toBeUndefined();
  });

  it('fails when the turn draws nothing or its chat is closed', async () => {
    await change('Show the total');
    endTurn(chats[0]);
    await waitFor(async () => expect((await get()).drawing?.why).toBe('The chat drew no new version'));
    await change('');
    draws.closed(chats[0].id);
    await waitFor(async () => expect((await get()).drawing?.why).toBe('The chat that drew it was closed'));
  });

  it('asked while one is drawn becomes the version after it', async () => {
    await change('Show the total', { version: 1 });
    await change('Make it blue', { version: 1 });
    expect((await get()).drawing).toMatchObject({ version: 2, text: 'Show the total', waiting: 'Make it blue' });
    expect(briefs(chats[0])).toHaveLength(1);
    draw('order.v2.html', 'total');
    endTurn(chats[0]);
    await waitFor(() => expect(briefs(chats[0])).toHaveLength(2));
    expect(briefs(chats[0])[1]).toContain('Start from .mekk/designs/refunds/order.v2.html');
    expect(await versions()).toEqual([1, 2]);
    draw('order.v3.html', 'blue');
    endTurn(chats[0]);
    await waitFor(async () => expect(await versions()).toEqual([1, 2, 3]));
    expect(told).toEqual(['order 2 drawing', 'order 2 drawing', 'order 2 done', 'order 3 drawing', 'order 3 done']);
  });

  it('that fails keeps what was asked meanwhile too', async () => {
    await change('Show the total');
    await change('Make it blue');
    endTurn(chats[0], { error: 'API Error: 500' });
    await waitFor(async () => expect((await get()).drawing?.text).toBe('Show the total\nMake it blue'));
  });

  it('fails when the turn before it does, and does not go out later', async () => {
    saved.set('s0', chat());
    card.chats = 's0';
    chats[0].sendPrompt('Something else');
    await change('Show the total');
    expect(briefs(chats[0])).toEqual(['Something else']);
    endTurn(chats[0], { error: 'API Error: 500' });
    await waitFor(() => expect(told.at(-1)).toBe('order 2 failed'));
    expect(chats[0].queuedMessages).toEqual([]);
  });

  it('is refused for a sketch the card does not link, and without words', async () => {
    expect((await change('Bigger', { screen: 'list' })).status).toBe(409);
    expect((await change(' ')).status).toBe(409);
    expect((await call('POST', { op: 'change', card: 'k1' })).status).toBe(400);
    expect(chats).toHaveLength(0);
  });
});

describe('an older version', () => {
  it('becomes the newest as a copy with the next number', async () => {
    await change('Show the total');
    expect((await post({ op: 'newest', version: 1 })).status).toBe(409);
    draw('order.v2.html', 'total');
    endTurn(chats[0]);
    await waitFor(async () => expect(await versions()).toEqual([1, 2]));
    const now = (await (await post({ op: 'newest', version: 1 })).json()) as CardSketch;
    expect(now.versions.map((v) => [v.version, v.summary])).toEqual([
      [1, 'first'],
      [2, 'total'],
      [3, 'Version 1 again'],
    ]);
    expect(readFileSync(file('order.v3.html'), 'utf8')).toBe(page('first'));
    expect((await post({ op: 'newest', version: 9 })).status).toBe(409);
  });
});

describe('Draw one', () => {
  it('makes a design from the task, which the chat draws as version 1', async () => {
    const reply = await call('POST', { op: 'draw', card: 'k1', text: 'A phone page with the reason' });
    const made = (await reply.json()) as CardSketch;
    expect(made).toMatchObject({ slug: 'refund-an-order', screen: 'refund-an-order', app: 'phone', versions: [] });
    expect(made.drawing).toMatchObject({ state: 'drawing', version: 1 });
    const [brief] = briefs(chats[0]);
    for (const part of ['refund-an-order.v1.html', 'A phone page with the reason', 'Give the money back.'])
      expect(brief).toContain(part);
    card.text = `${card.text}\n${sketchLine(made.name, made.slug, made.screen)}`;
    draw('refund-an-order.v1.html', 'the reason', made.slug);
    endTurn(chats[0]);
    const at = { card: 'k1', slug: made.slug, screen: made.screen };
    await waitFor(async () => expect((await get(at)).versions.map((v) => v.version)).toEqual([1]));
    expect((await get(at)).chat).toBe('s1');
    const second = (await (await call('POST', { op: 'draw', card: 'k1', text: 'Another' })).json()) as CardSketch;
    expect(second.slug).toBe('refund-an-order-2');
    expect(readState(repo, second.slug)?.versions).toEqual([]);
  });
});

describe('a restart of the host', () => {
  it('takes in a version that was done, and fails the others', async () => {
    await change('Show the total');
    chats[0].close();
    draw('order.v2.html', 'total');
    draws.resume();
    await waitFor(async () => expect(await versions()).toEqual([1, 2]));
    await change('Make it blue');
    draws.resume();
    await waitFor(async () => expect((await get()).drawing).toMatchObject({ state: 'failed', text: 'Make it blue' }));
  });
});
