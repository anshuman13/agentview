import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as assistant from '../integrations/assistant.js';
import { readState, writeState } from '../session/build/design/designFiles.js';
import { heldBody, hold, holdFile, type Held } from './held.js';
import { bringIn, sendDesigns, sharedDesigns, sharedFile, sharedSketch, type Ask } from './share.js';

let root = '';
let mine = '';
let hubDir = '';
let rows: ReturnType<typeof vi.spyOn>;
const design = (cwd: string, versions: number[], name = 'Order') => {
  const dir = path.join(cwd, '.mekk/designs/refunds');
  mkdirSync(dir, { recursive: true });
  for (const v of versions) writeFileSync(path.join(dir, `order.v${v}.html`), `<html>${v}`);
  writeState(cwd, 'refunds', {
    run: 'plan',
    list: { title: 'Refunds', screens: [{ id: 'order', name, app: 'phone', change: 'new', why: '' }] },
    listed: true,
    reason: '',
    draw: ['order'],
    versions: versions.map((version) => ({ screen: 'order', version, at: version, summary: '', states: [] })),
    before: {},
    approved: { order: 1 },
    unseen: [],
    notes: [],
    rounds: 0,
    pictures: {},
  });
};

const ask = { card: 'k1', slug: 'refunds', screen: 'order' };
let posts: string[] = [];

// The Mac with the hub, which has only what was sent to it.
const hub: Ask = async (route, init) => {
  const url = new URL(`http://hub/${route}`);
  const q = Object.fromEntries(url.searchParams) as Record<string, string>;
  const state = readState(path.join(hubDir, 'shop'), 'refunds');
  if (init) posts.push(url.pathname);
  if (url.pathname === '/held' && init)
    return Response.json({ wants: hold(heldBody.parse(JSON.parse(String(init.body))) as unknown as Held, hubDir) });
  if (url.pathname === '/held/file') {
    const at = { project: q.project, slug: q.slug, screen: q.screen, version: Number(q.version) };
    holdFile(at, Buffer.from(init?.body as Uint8Array), hubDir);
    return Response.json({ ok: true });
  }
  if (!state) return new Response('', { status: 404 });
  if (url.pathname === '/held') return Response.json({ project: 'shop', slug: 'refunds', design: state });
  if (url.pathname === '/sketch') return Response.json({ ...ask, versions: state.versions });
  if (url.pathname === '/designs')
    return Response.json([{ slug: 'refunds', screen: 'order', version: state.versions.at(-1)?.version, at: 9 }]);
  const file = Bun.file(path.join(hubDir, `shop/.mekk/designs/refunds/order.v${q.version}.html`));
  return (await file.exists()) ? new Response(await file.text()) : new Response('', { status: 404 });
};
const away: Ask = () => Promise.reject(new Error('no route to host'));

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'board-share-')));
  mine = path.join(root, 'here/shop');
  hubDir = path.join(root, 'hub');
  mkdirSync(mine, { recursive: true });
  posts = [];
  rows = vi
    .spyOn(assistant, 'hubRows')
    .mockResolvedValue([
      { id: 'k1', status: 'card', repo: mine, text: '![Order](sketch:refunds/order)', group_name: null },
    ] as never);
});
afterEach(() => {
  rows.mockRestore();
  rmSync(root, { recursive: true, force: true });
});

const text = async (version: string, from: Ask) => {
  const got = await sharedFile(ask, version, from);
  return 'data' in got ? got.data.toString() : got.problem;
};

describe('the designs of a Mac', () => {
  it('are sent to the Mac with the hub once, and then only what is new', async () => {
    design(mine, [1, 2]);
    const seen = new Map<string, number>();
    expect(await sendDesigns([mine, path.join(root, 'gone')], hub, seen)).toBe(2);
    expect(readState(path.join(hubDir, 'shop'), 'refunds')?.versions.map((v) => v.version)).toEqual([1, 2]);
    posts = [];
    expect(await sendDesigns([mine], hub, seen)).toBe(0);
    expect(posts).toEqual([]);
    design(mine, [1, 2, 3], 'The order');
    expect(await sendDesigns([mine], hub, new Map())).toBe(1);
    const held = readState(path.join(hubDir, 'shop'), 'refunds');
    expect(held?.versions.map((v) => v.version)).toEqual([1, 2, 3]);
    expect(held?.list.screens).toMatchObject([{ id: 'order', name: 'The order' }]);
  });

  it('are sent again after a round that failed', async () => {
    design(mine, [1]);
    const seen = new Map<string, number>();
    await expect(sendDesigns([mine], away, seen)).rejects.toThrow('no route');
    expect(await sendDesigns([mine], hub, seen)).toBe(1);
  });

  it('never leave the folder of their project', () => {
    expect(() => holdFile({ project: '..', slug: 'refunds', screen: 'order', version: 1 }, Buffer.from(''))).toThrow();
    expect(() => holdFile({ project: 'shop', slug: '../x', screen: 'order', version: 1 }, Buffer.from(''))).toThrow();
    expect(() => holdFile({ project: 'shop', slug: 'x', screen: '../x', version: 1 }, Buffer.from(''))).toThrow();
  });
});

describe('a sketch that another Mac drew', () => {
  it('is read from the Mac with the hub, and the newest version wins', async () => {
    expect(await sharedSketch(ask, hub)).toBeNull();
    design(path.join(hubDir, 'shop'), [1, 2]);
    expect((await sharedSketch(ask, hub))?.versions).toHaveLength(2);
    expect(await text('2', hub)).toBe('<html>2');
    expect((await sharedDesigns(ask, hub))?.map((s) => s.version)).toEqual([2]);
    design(mine, [1, 2, 3]);
    expect((await sharedSketch(ask, hub))?.versions).toHaveLength(3);
    expect((await sharedDesigns(ask, hub))?.map((s) => s.version)).toEqual([3]);
  });

  it('shows what this Mac has while the other is away', async () => {
    design(mine, [1]);
    expect((await sharedSketch(ask, away))?.versions).toHaveLength(1);
    expect(await text('1', away)).toBe('<html>1');
    expect(await text('2', away)).toBe('This design has no such file');
  });

  it('is brought here before a change, and what is here stays', async () => {
    design(mine, [1]);
    design(path.join(hubDir, 'shop'), [1, 2]);
    await bringIn(ask, hub, path.join(root, 'held'));
    const state = readState(mine, 'refunds');
    expect(state?.versions.map((v) => v.version)).toEqual([1, 2]);
    expect(state?.approved).toEqual({ order: 1 });
    expect(await text('2', away)).toBe('<html>2');
  });

  it('is kept beside the projects when this Mac has no such design', async () => {
    design(path.join(hubDir, 'shop'), [1]);
    await bringIn(ask, hub, path.join(root, 'held'));
    expect(readState(path.join(root, 'held/shop'), 'refunds')?.versions).toHaveLength(1);
    expect(readState(mine, 'refunds')).toBeNull();
  });
});
