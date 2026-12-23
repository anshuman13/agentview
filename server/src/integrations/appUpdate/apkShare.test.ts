import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { systemRoutes } from '../../http/openRoutes.js';
import type { Ctx, RouteDeps } from '../../http/routeTypes.js';
import { apkShare } from './apkShare.js';

const servers: Bun.Server<undefined>[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) void s.stop(true);
});

// A Mac on its own port that serves the real routes. Its peers are the Macs in `peers`, which a test fills in later.
function mac(code: number | null, o: { json?: boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'apk-share-'));
  const file = path.join(dir, 'AgentView.apk');
  const build = (n: number) => {
    writeFileSync(file, `apk ${n}`);
    if (o.json !== false)
      writeFileSync(
        path.join(dir, 'AgentView.json'),
        JSON.stringify({ versionCode: n, versionName: `1.${n}`, commit: `c${n}` }),
      );
  };
  if (code) build(code);
  const m = {
    peers: [] as string[],
    asked: [] as string[],
    told: 0,
    building: false,
    now: 1_000,
    build,
    url: '',
    stop: () => server.stop(true),
  };
  const share = apkShare({
    apk: file,
    dir: path.join(dir, 'peer'),
    building: () => m.building,
    peers: async () => m.peers,
    tell: () => m.told++,
    now: () => m.now,
    askLimit: 300,
  });
  const routes = systemRoutes({ apk: share } as unknown as RouteDeps);
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (req) => {
      const url = new URL(req.url);
      m.asked.push(`${req.method} ${url.pathname}${url.search}`);
      const route = routes[`${req.method} ${url.pathname}`] ?? routes[`ANY ${url.pathname}`];
      const out = await route.run({ req, url } as Ctx);
      if (out instanceof Response) return out;
      const reply = out as { status?: number; body?: unknown };
      return reply.status ? Response.json(reply.body, { status: reply.status }) : Response.json(out);
    },
  });
  servers.push(server);
  m.url = server.url.origin;
  const version = () =>
    fetch(`${m.url}/api/apk/version`).then(
      (r) => r.json() as Promise<{ versionCode: number | null; building: boolean }>,
    );
  const apk = () => fetch(`${m.url}/api/app.apk`);
  return Object.assign(m, { version, apk, share });
}

describe('phone updates from any Mac', () => {
  it('answers with the newest of several builds and serves that one with its length', async () => {
    const [here, a, b] = [mac(5), mac(9), mac(7)];
    here.peers = [a.url, b.url];
    expect(await here.version()).toEqual({
      versionCode: 9,
      versionName: '1.9',
      commit: 'c9',
      building: false,
    } as never);
    const res = await here.apk();
    expect(res.headers.get('content-length')).toBe('5');
    expect(await res.text()).toBe('apk 9');
    await here.apk();
    expect(a.asked.filter((x) => x.includes('app.apk'))).toEqual(['GET /api/app.apk?peer=1']);
  });

  it('serves its own build when it is as new as the others', async () => {
    const [here, a] = [mac(9), mac(9)];
    here.peers = [a.url];
    expect((await here.version()).versionCode).toBe(9);
    expect((await here.apk()).status).toBe(200);
    expect(a.asked).toEqual(['GET /api/apk/version?peer=1']);
  });

  it('counts an APK without AgentView.json as none', async () => {
    const here = mac(5, { json: false });
    expect((await here.version()).versionCode).toBeNull();
    expect((await here.apk()).status).toBe(404);
  });

  it('skips a Mac that is offline or never answers', async () => {
    const [here, off, a] = [mac(null), mac(12), mac(7)];
    const stuck = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Promise<Response>(() => undefined) });
    servers.push(stuck);
    await off.stop();
    here.peers = [off.url, stuck.url.origin, a.url];
    expect((await here.version()).versionCode).toBe(7);
    expect(await (await here.apk()).text()).toBe('apk 7');
  });

  it('never makes a Mac that was asked ask its own peers', async () => {
    const [here, a] = [mac(5), mac(9)];
    here.peers = [a.url];
    a.peers = [here.url];
    await here.version();
    await here.apk();
    await here.share.built();
    expect(here.asked.filter((x) => x.includes('peer') || x.startsWith('POST'))).toEqual([]);
    expect(a.asked).toEqual(['GET /api/apk/version?peer=1', 'GET /api/app.apk?peer=1', 'POST /api/apk/built']);
  });

  it('serves nothing older than the version it reported when the newer Mac goes away', async () => {
    const [here, a] = [mac(5), mac(9)];
    here.peers = [a.url];
    expect((await here.version()).versionCode).toBe(9);
    await a.stop();
    expect((await here.apk()).status).toBe(503);
    here.now += 60_000;
    expect((await here.apk()).status).toBe(503);
    expect((await here.version()).versionCode).toBe(5);
    expect(await (await here.apk()).text()).toBe('apk 5');
  });

  it('keeps the answer for under a minute, and asks again at once after a build on another Mac', async () => {
    const [here, a] = [mac(5), mac(9)];
    here.peers = [a.url];
    a.peers = [here.url];
    a.building = true;
    expect(await here.version()).toMatchObject({ versionCode: 9, building: true });
    a.build(10);
    a.building = false;
    expect((await here.version()).versionCode).toBe(9);
    await a.share.built();
    expect([a.told, here.told]).toEqual([1, 1]);
    expect(await here.version()).toMatchObject({ versionCode: 10, building: false });
    a.build(11);
    here.now += 59_000;
    expect((await here.version()).versionCode).toBe(11);
  });
});
