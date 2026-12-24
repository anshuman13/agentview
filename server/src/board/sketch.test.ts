import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CardSketch, LinkableSketch } from '../../../shared/board/sketch.js';
import type { RouteDeps } from '../http/routeTypes.js';
import { createRoutes } from '../http/routes.js';
import * as assistant from '../integrations/assistant.js';
import { writeState } from '../session/build/design/designFiles.js';
import { cardImage } from './sketch.js';

let root = '';
let repo = '';
let rows: ReturnType<typeof vi.spyOn>;
const dir = (slug: string, cwd = repo) => path.join(cwd, '.mekk/designs', slug);

function design(slug: string, screens: Record<string, number>, cwd = repo) {
  mkdirSync(dir(slug, cwd), { recursive: true });
  const all = Object.entries(screens);
  const versions = all.flatMap(([screen, count]) =>
    Array.from({ length: count }, (_, i) => ({ screen, version: i + 1, at: i + 1, summary: '', states: [] })),
  );
  for (const v of versions)
    writeFileSync(path.join(dir(slug, cwd), `${v.screen}.v${v.version}.html`), `${slug} ${v.screen} ${v.version}`);
  writeState(cwd, slug, {
    run: 'r',
    list: {
      title: `The ${slug}`,
      screens: all.map(([id]) => ({ id, name: id.toUpperCase(), app: 'phone', change: 'new', why: 'x' })),
    },
    listed: true,
    reason: '',
    draw: all.map(([id]) => id),
    versions,
    before: {},
    approved: {},
    unseen: [],
    notes: [],
    rounds: 1,
    pictures: {},
  });
}

const card = (id: string, text: string, more = {}) => ({ id, status: 'card', text, repo, group_name: null, ...more });

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'board-sketch-')));
  repo = path.join(root, 'shop');
  design('refunds', { order: 2, list: 0 });
  design('stock', { shelf: 1 });
  writeFileSync(path.join(root, 'secret.v1.html'), 'secret');
  rows = vi
    .spyOn(assistant, 'hubRows')
    .mockResolvedValue([
      card('k1', 'Refund an order\n![Order](sketch:refunds/order)\nand more'),
      card('old', 'Drawing: Order in .mekk/designs/refunds'),
      card('out', '![Secret](sketch:../../../secret)\n![Secret](sketch:leads-out/secret)'),
      { ...card('todo', '![Order](sketch:refunds/order)'), status: 'open' },
    ] as never);
});
afterEach(() => {
  rows.mockRestore();
  rmSync(root, { recursive: true, force: true });
});

function get(route: string, query: Record<string, string>) {
  const { dispatch } = createRoutes({ chats: () => new Map(), runs: () => [] } as unknown as RouteDeps);
  const url = new URL(`http://x/api/board/${route}?${new URLSearchParams(query)}`);
  return dispatch(new Request(url), url, '::1');
}
const order = { card: 'k1', slug: 'refunds', screen: 'order' };

describe('the sketch of a card', () => {
  it('is served in the asked version, without scripts, and in the newest one by itself', async () => {
    const first = await get('sketch/file', { ...order, version: '1' });
    expect(await first.text()).toBe('refunds order 1');
    expect(first.headers.get('content-security-policy')).toContain("sandbox; default-src 'none'");
    expect(await (await get('sketch/file', order)).text()).toBe('refunds order 2');
    expect(await (await get('sketch/file', { ...order, card: 'old' })).text()).toBe('refunds order 2');
  });

  it('comes with its versions, and says which one is gone', async () => {
    rmSync(path.join(dir('refunds'), 'order.v1.html'));
    const sketch = (await (await get('sketch', order)).json()) as CardSketch;
    expect(sketch).toMatchObject({ slug: 'refunds', screen: 'order', name: 'ORDER', app: 'phone' });
    expect(sketch.versions.map((v) => [v.version, v.problem])).toEqual([
      [1, 'The file of this version is gone'],
      [2, undefined],
    ]);
  });

  it('is a 404 when the card does not link it, leads out of the designs folder or is unknown', async () => {
    const elsewhere = path.join(root, 'elsewhere');
    design('leads-out', { secret: 1 }, elsewhere);
    symlinkSync(dir('leads-out', elsewhere), dir('leads-out'));
    const asks = [
      { ...order, slug: 'stock', screen: 'shelf' },
      { ...order, screen: 'list' },
      { ...order, card: 'nobody' },
      { ...order, card: 'todo' },
      { card: 'out', slug: '../../..', screen: 'secret' },
      { card: 'out', slug: '..', screen: '../../secret' },
      { card: 'out', slug: 'leads-out', screen: 'secret' },
      {},
    ];
    for (const ask of asks)
      for (const route of ['sketch', 'sketch/file'])
        expect([ask, (await get(route, ask as Record<string, string>)).status]).toEqual([ask, 404]);
    for (const version of ['0', '3', '1.5', '', '../1'])
      expect((await get('sketch/file', { ...order, version })).status).toBe(404);
  });

  it('is a 404 when its file is a link that leads out', async () => {
    const file = path.join(dir('refunds'), 'order.v2.html');
    rmSync(file);
    symlinkSync(path.join(root, 'secret.v1.html'), file);
    expect((await get('sketch/file', { ...order, version: '2' })).status).toBe(404);
  });
});

describe('the designs a card can link', () => {
  it('are the screens with a version, newest first, each with its newest one', async () => {
    const list = (await (await get('designs', { card: 'k1' })).json()) as LinkableSketch[];
    expect(list).toEqual([
      { slug: 'refunds', screen: 'order', name: 'ORDER', title: 'The refunds', app: 'phone', version: 2, at: 2 },
      { slug: 'stock', screen: 'shelf', name: 'SHELF', title: 'The stock', app: 'phone', version: 1, at: 1 },
    ]);
    const picture = await get('designs/file', { card: 'k1', slug: 'stock', screen: 'shelf' });
    expect(await picture.text()).toBe('stock shelf 1');
    expect((await get('designs', { card: 'nobody' })).status).toBe(404);
    expect((await get('designs/file', { card: 'nobody', slug: 'stock', screen: 'shelf' })).status).toBe(404);
  });

  it('come from the repo of the project, else of the Board, for a card without one', async () => {
    const other = path.join(root, 'garden');
    design('beds', { plan: 1 }, other);
    const none = { repo: null };
    rows.mockResolvedValue([
      card('shop', '', { group_name: 'Shop' }),
      card('garden', '', { repo: other, group_name: 'Garden' }),
      card('new', '', { ...none, group_name: 'Garden' }),
      card('loose', '', none),
    ] as never);
    const forNew = async (project: string) =>
      ((await (await get('designs', { project })).json()) as LinkableSketch[]).map((s) => s.slug).sort();
    const slugs = async (id: string) =>
      ((await (await get('designs', { card: id })).json()) as LinkableSketch[]).map((s) => s.slug).sort();
    expect(await slugs('new')).toEqual(['beds']);
    expect(await slugs('loose')).toEqual(['beds', 'refunds', 'stock']);
    // A task that is not made yet has only the project it will get.
    expect(await forNew('Garden')).toEqual(['beds']);
    expect(await forNew('')).toEqual(['beds', 'refunds', 'stock']);
  });
});

describe('an image in a task', () => {
  it('is served when it was put in a task or the card links it, and no other file is', async () => {
    const images = path.join(root, 'images');
    mkdirSync(images);
    const [put, linked, other] = [path.join(images, 'till.png'), path.join(root, 'a.png'), path.join(root, 'b.png')];
    for (const file of [put, linked, other]) writeFileSync(file, file);
    rows.mockResolvedValue([card('k1', `![a](${linked})`)] as never);
    const read = async (id: string, file: string) => (await cardImage(id, file, images))?.body.toString() ?? null;
    expect(await read('', put)).toBe(put);
    expect(await read('k1', linked)).toBe(linked);
    expect(await read('k1', other)).toBeNull();
    expect(await read('', linked)).toBeNull();
    expect(await read('k1', `${images}/../b.png`)).toBeNull();
    expect(await read('', path.join(images, 'gone.png'))).toBeNull();
  });
});
