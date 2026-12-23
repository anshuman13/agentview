import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BuildDesign } from '../../../shared/protocol.js';
import type { RouteDeps } from './routeTypes.js';
import { createRoutes } from './routes.js';
import { copyReference, restoreVersion, writeState } from '../session/build/design/designFiles.js';

const PNG = Buffer.from('\x89PNG\r\n\x1a\nrest', 'latin1');
let root = '';
let cwd = '';
const dir = () => path.join(cwd, '.mekk/designs/memory');
const req = vi.fn(async (_: unknown): Promise<unknown> => null);

beforeEach(() => {
  req.mockReset();
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'design-routes-')));
  cwd = path.join(root, 'project');
  mkdirSync(dir(), { recursive: true });
  writeFileSync(path.join(root, 'secret.html'), 'secret');
  writeFileSync(path.join(dir(), 'memory.v1.html'), '<p>one</p>');
  const version = (n: number) => ({ screen: 'memory', version: n, at: 1, summary: '', states: [] });
  writeState(cwd, 'memory', {
    run: 'r',
    list: {
      title: 'Memory',
      screens: [{ id: 'memory', name: 'Memory', app: 'desktop', change: 'new', why: 'x' }],
    },
    listed: true,
    reason: '1 new screen',
    draw: ['memory'],
    versions: [version(1), version(2), version(3)],
    before: {},
    approved: {},
    unseen: [],
    notes: [],
    rounds: 1,
    pictures: {},
  });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function call(method: string, query: string, body?: unknown) {
  const run = { id: 'r', kind: 'build', chatId: 'c1', state: 'paused', why: '', phase: 'design', cwd };
  const { dispatch } = createRoutes({
    chats: () => new Map([['c1', { id: 'c1', cwd }]]),
    runs: () => [{ ...run, design: { slug: 'memory', path: 'design', at: 1 } }],
    lastViewed: () => 'c1',
    host: { req },
  } as unknown as RouteDeps);
  const url = new URL(`http://x/api/build/design${query}`);
  return dispatch(new Request(url, { method, ...(body !== undefined && { body: JSON.stringify(body) }) }), url, '::1');
}
const file = (name: string) => call('GET', `/file?chat=c1&name=${encodeURIComponent(name)}`);

describe('the files of a design', () => {
  it('serves a known version without scripts', async () => {
    const res = await file('memory.v1.html');
    expect(await res.text()).toBe('<p>one</p>');
    expect(res.headers.get('content-security-policy')).toContain("sandbox; default-src 'none'");
  });

  it('refuses other names, links, folders and files over 1 MB', async () => {
    symlinkSync(path.join(root, 'secret.html'), path.join(dir(), 'memory.v2.html'));
    writeFileSync(path.join(dir(), 'memory.v3.html'), 'x'.repeat(1_000_001));
    for (const name of [
      'state.json',
      '../../../../secret.html',
      'other.v1.html',
      'memory.v9.html',
      '',
      'memory.v2.html',
    ])
      expect((await file(name)).status).toBe(404);
    expect(await (await file('memory.v3.html')).json()).toEqual({
      error: 'This version is over 1 MB, too large to show',
    });
    const view = (await (await call('GET', '?chat=c1')).json()) as BuildDesign;
    expect(view.screens[0].versions.map((v) => v.problem)).toEqual([
      undefined,
      'The file of this version is gone',
      'This version is over 1 MB, too large to show',
    ]);
  });

  it('refuses a design folder that is a link', async () => {
    const elsewhere = path.join(root, 'elsewhere');
    rmSync(dir(), { recursive: true });
    mkdirSync(elsewhere);
    writeFileSync(path.join(elsewhere, 'memory.v1.html'), 'secret');
    symlinkSync(elsewhere, dir());
    expect((await file('memory.v1.html')).status).toBe(404);
    expect(() => restoreVersion(cwd, 'memory', 'memory', 1)).not.toThrow();
  });

  it('copies the picture of a reference only when it is one inside the project', async () => {
    writeFileSync(path.join(root, 'out.png'), PNG);
    writeFileSync(path.join(cwd, 'in.png'), PNG);
    writeFileSync(path.join(cwd, 'keys.png'), 'TOKEN=1');
    symlinkSync(path.join(root, 'out.png'), path.join(cwd, 'link.png'));
    const copy = (image: string) => copyReference(cwd, 'memory', 'memory', image);
    for (const image of ['../out.png', path.join(root, 'out.png'), 'link.png', 'keys.png', 'gone.png'])
      expect(copy(image)).toBeNull();
    expect(copy('in.png')).toBe('memory.reference.png');
    expect((await file('memory.reference.png')).headers.get('content-type')).toBe('image/png');
  });
});

describe('an answer to the design', () => {
  it('goes to the build of the named chat, and its refusal comes back', async () => {
    const act = { op: 'approve', screen: 'memory', version: 1 };
    expect((await call('POST', '?chat=c1', act)).status).toBe(200);
    expect(req).toHaveBeenCalledWith({ op: 'design', id: 'c1', act });
    expect((await call('POST', '?chat=gone', act)).status).toBe(404);
    expect((await call('POST', '?chat=c1', { op: 'approve', screen: 'memory' })).status).toBe(400);
    req.mockRejectedValue(new Error('The design step is over'));
    const res = await call('POST', '?chat=c1', act);
    expect([res.status, await res.json()]).toEqual([409, { error: 'The design step is over' }]);
  });
});
