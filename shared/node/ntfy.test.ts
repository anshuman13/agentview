import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stubEnv, stubGlobal, unstubAllEnvs, unstubAllGlobals } from '../../testing.js';
import { each } from '../testEach.js';
import { headline, pushNtfy, pushStatus, refusal, registerPush, removePush, setObserveFile } from './ntfy.js';
import { readTarget, setPushFile } from './pushTarget.js';
import { phoneKeys } from './testPush.js';

const ORIGIN = 'http://100.64.0.1:7777';
const S = 'https://push.example.org';

type Got = { url: string; headers: Record<string, string>; body: Buffer };
let tmp = '';
let got: Got[] = [];
let answer = (_req: Request) => new Response('');
let server: Bun.Server<undefined>;
let own = '';

const pushFile = () => path.join(tmp, 'push.json');
const observe = (cfg: object) => writeFileSync(path.join(tmp, 'observe.json'), JSON.stringify(cfg));

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'ntfy-test-'));
  setPushFile(pushFile());
  setObserveFile(path.join(tmp, 'observe.json'));
  got = [];
  answer = () => new Response('');
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (req) => {
      const body = Buffer.from(await req.arrayBuffer());
      if (req.method === 'POST') got.push({ url: req.url, headers: Object.fromEntries(req.headers), body });
      return answer(req);
    },
  });
  own = `http://127.0.0.1:${server.port}`;
});
afterEach(async () => {
  await server.stop(true);
  unstubAllEnvs();
  unstubAllGlobals();
  rmSync(tmp, { recursive: true });
});

each(
  'a push address must be on the own server',
  [
    { name: 'same server', to: `${S}/upAbc?up=1`, ok: true },
    { name: 'upper case', to: 'HTTPS://PUSH.Example.ORG/upAbc', ok: true },
    { name: 'the default port', to: 'https://push.example.org:443/upAbc', ok: true },
    { name: 'a path in the setting', to: `${S}/upAbc`, server: `${S}/x`, ok: true },
    { name: 'another port', to: 'https://push.example.org:8443/upAbc' },
    { name: 'another scheme', to: 'http://push.example.org/upAbc' },
    { name: 'a foreign host', to: 'https://push.example.com/upAbc' },
    { name: 'the own host as a subdomain', to: 'https://push.example.org.example.com/upAbc' },
    { name: 'a user name', to: 'https://me@push.example.org/upAbc' },
    { name: 'the own host as a user name', to: 'https://push.example.org@example.com/upAbc' },
    { name: 'a bare topic', to: 'mytopic' },
    { name: 'no server', to: `${S}/upAbc`, server: '' },
    { name: 'a server that is no address', to: `${S}/upAbc`, server: 'push.example.org' },
    { name: 'http, first NetBird address', to: 'http://100.64.0.0/up', server: 'http://100.64.0.0', ok: true },
    { name: 'http, last NetBird address', to: 'http://100.127.255.255/up', server: 'http://100.127.255.255', ok: true },
    { name: 'http, below the range', to: 'http://100.63.255.255/up', server: 'http://100.63.255.255' },
    { name: 'http, above the range', to: 'http://100.128.0.0/up', server: 'http://100.128.0.0' },
    { name: 'http, this Mac', to: 'http://127.0.0.1:81/up', server: 'http://127.0.0.1:81', ok: true },
    { name: 'http, a name', to: 'http://localhost/up', server: 'http://localhost' },
    { name: 'http, a NetBird name', to: 'http://mac.netbird.cloud/up', server: 'http://mac.netbird.cloud' },
    ...['https://ntfy.sh', 'https://NTFY.SH', 'http://ntfy.sh', 'https://eu.ntfy.sh', 'https://ntfy.sh.'].map((n) => ({
      name: `${n} as the server`,
      to: `${n}/up`,
      server: n,
    })),
    { name: 'ntfy.sh with another server set', to: 'https://ntfy.sh/up' },
  ],
  (c) => {
    const why = refusal(c.to, c.server ?? S);
    expect(!why).toBe(!!c.ok);
    expect(why).not.toContain('example');
  },
);

const extra = { kind: 'needs' } as const;

describe('the plain topic', () => {
  it('gets the text and token on the own server', async () => {
    observe({ ntfyServer: own, ntfy: `${own}/agents`, ntfyToken: 'tk_x' });
    expect(await pushNtfy('Needs you in café', 'Fix it', 'Allow?', 'http://x', 'view, Open, http://x', extra)).toBe(
      true,
    );
    expect(got).toHaveLength(1);
    expect(got[0].url).toBe(`${own}/agents`);
    expect(got[0].body.toString()).toBe('Fix it\nAllow?');
    expect(got[0].headers).toMatchObject({
      title: `=?UTF-8?B?${Buffer.from('Needs you in café').toString('base64')}?=`,
      click: 'http://x',
      actions: 'view, Open, http://x',
      authorization: 'Bearer tk_x',
    });
  });

  it('is not posted to anywhere else', async () => {
    const fetched: unknown[] = [];
    stubGlobal('fetch', async (url: unknown) => {
      fetched.push(url);
      return new Response('');
    });
    for (const cfg of [
      {},
      { ntfy: 'topic' },
      { ntfy: `${own}/agents` },
      { ntfyServer: own },
      { ntfyServer: own, ntfy: 'off' },
      { ntfyServer: own, ntfy: 'topic', ntfyToken: 'tk_x' },
      { ntfyServer: 'https://ntfy.sh', ntfy: 'https://ntfy.sh/topic', ntfyToken: 'tk_x' },
    ]) {
      observe(cfg);
      expect(await pushNtfy('t', 's', 'b', '', '', extra)).toBe(false);
    }
    observe({ ntfyServer: own });
    stubEnv('AGENTVIEW_NTFY', 'topic');
    expect(await pushNtfy('t', 's', 'b', '', '', extra)).toBe(false);
    expect(fetched).toEqual([]);
  });

  it('is named at start when ignored, without the topic or an address', async () => {
    observe({ ntfy: 'https://ntfy.sh/secret-topic' });
    expect(await pushStatus()).toBe(
      'push off\nthe ntfy topic is ignored: no ntfyServer is set in ~/.mekk/observe.json',
    );
    observe({ ntfyServer: own, ntfy: 'secret-topic' });
    expect(await pushStatus()).toBe(
      'push off\nthe ntfy topic is ignored: it is not on the ntfyServer in ~/.mekk/observe.json',
    );
    observe({ ntfyServer: own, ntfy: `${own}/agents` });
    expect(await pushStatus()).toBe('push on');
  });
});

describe('the phone', () => {
  const phone = phoneKeys();
  const endpoint = () => `${own}/upSecret123?up=1`;
  const register = () => registerPush({ endpoint: endpoint(), ...phone.keys }, ORIGIN);
  const send = () =>
    pushNtfy('Needs you', 'Fix it', 'Allow ls?', 'http://x/?chat=c-77', 'http, Done, http://x/done, method=POST', {
      kind: 'needs',
      target: { type: 'chat', id: 'c-77' },
    });

  beforeEach(() => observe({ ntfyServer: own, ntfy: `${own}/agents`, ntfyToken: 'tk_x' }));

  it('gets one encrypted push that shows nothing of what it says', async () => {
    expect(await register()).toEqual({ status: 200, body: { ok: true, reachable: true } });
    expect(await send()).toBe(true);
    expect(got).toHaveLength(1);
    expect(got[0].url).toBe(endpoint());
    expect(got[0].headers).toMatchObject({ 'content-encoding': 'aes128gcm', ttl: '86400' });
    expect(got[0].headers.authorization).toBeUndefined();
    const seen = `${got[0].url} ${JSON.stringify(got[0].headers)} ${got[0].body.toString('latin1')}`;
    for (const part of ['Needs you', 'Fix it', 'Allow', 'Done', 'http://x', 'c-77', 'needs', 'tk_x'])
      expect(seen).not.toContain(part);
    expect(JSON.parse(phone.open(got[0].body))).toMatchObject({
      origin: ORIGIN,
      title: 'Needs you',
      text: 'Fix it\nAllow ls?',
      kind: 'needs',
      target: { type: 'chat', id: 'c-77' },
      actions: [{ label: 'Done' }],
    });
  });

  it('is reached through the socket on the Mac that runs the server', async () => {
    const unix = path.join(tmp, 's');
    const paths: string[] = [];
    const local = Bun.serve({
      unix,
      fetch: (req) => {
        paths.push(new URL(req.url).pathname);
        return new Response('');
      },
    });
    observe({ ntfyServer: own, ntfySocket: unix });
    expect((await register()).body).toEqual({ ok: true, reachable: true });
    expect(await send()).toBe(true);
    await local.stop(true);
    expect(paths).toEqual(['/v1/health', '/upSecret123']);
    expect(got).toEqual([]);
  });

  it('gets nothing, also not as plain text, with a broken key or when its server is no longer the own one', async () => {
    writeFileSync(pushFile(), JSON.stringify({ endpoint: endpoint(), p256dh: 'x', auth: phone.keys.auth }));
    expect(await send()).toBe(false);
    writeFileSync(pushFile(), JSON.stringify({ endpoint: endpoint() }));
    expect(await send()).toBe(false);
    await register();
    observe({ ntfyServer: S, ntfy: `${S}/agents` });
    expect(await send()).toBe(false);
    expect(got).toEqual([]);
    expect(await pushStatus()).toBe('push off\nthe phone gets no pushes: its address is not on the ntfyServer');
  });

  it('is forgotten after a 404 or 410 and kept after any other failure, with nothing secret logged', async () => {
    const spies = [
      ...(['log', 'warn', 'error', 'info', 'debug'] as const).map((k) => spyOn(console, k)),
      spyOn(process.stderr, 'write'),
      spyOn(process.stdout, 'write'),
    ];
    await register();
    for (const status of [302, 403, 429, 500, 507]) {
      answer = () => new Response('', { status, headers: { location: `${own}/elsewhere` } });
      expect(await send()).toBe(false);
      expect(await readTarget()).not.toBeNull();
    }
    expect(got.map((g) => g.url)).toEqual(Array(5).fill(endpoint()));
    for (const status of [404, 410]) {
      answer = () => new Response('');
      await register();
      answer = () => new Response('', { status });
      expect(await send()).toBe(false);
      expect(await readTarget()).toBeNull();
    }
    await register();
    await server.stop(true);
    expect(await send()).toBe(false);
    expect(await readTarget()).not.toBeNull();
    const said = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    for (const s of spies) s.mockRestore();
    for (const part of ['upSecret123', '127.0.0.1', phone.keys.p256dh, phone.keys.auth])
      expect(said).not.toContain(part);
  });

  it('keeps a newer endpoint when the old one is gone', async () => {
    await register();
    const newer = `${own}/upNewer`;
    answer = (req) => new Response('', { status: req.method === 'POST' ? 410 : 200 });
    const real = globalThis.fetch;
    stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      const r = await real(...args);
      if (r.status === 410) await registerPush({ endpoint: newer, ...phone.keys }, ORIGIN);
      return r;
    });
    expect(await send()).toBe(false);
    expect((await readTarget())?.endpoint).toBe(newer);
  });

  it('is stored in a file only the user can read, one phone at a time', async () => {
    await register();
    expect(statSync(pushFile()).mode & 0o777).toBe(0o600);
    await registerPush({ endpoint: `${own}/upNewer`, ...phone.keys }, ORIGIN);
    expect(await removePush({ endpoint: endpoint() })).toEqual({ ok: true, removed: false });
    expect((await readTarget())?.endpoint).toBe(`${own}/upNewer`);
    expect(await removePush({ endpoint: `${own}/upNewer` })).toEqual({ ok: true, removed: true });
    expect(await readTarget()).toBeNull();
  });

  it('is told why it cannot register, without an address', async () => {
    const at = async (to: string) => {
      const { status, body } = await registerPush({ endpoint: to, ...phone.keys }, ORIGIN);
      expect(JSON.stringify(body)).not.toMatch(/example|127\.0|ntfy\.sh/);
      return { status, reason: 'reason' in body ? body.reason : '' };
    };
    for (const to of [`${S}/up`, 'https://ntfy.sh/up', 'https://eu.ntfy.sh/up', 'topic', own.replace('//', '//me@')])
      expect(await at(to)).toEqual({ status: 400, reason: 'other_server' });
    for (const cfg of [{}, { ntfyServer: 'https://ntfy.sh' }]) {
      observe(cfg);
      expect(await at('https://ntfy.sh/up')).toEqual({ status: 400, reason: 'no_server' });
    }
    expect(await readTarget()).toBeNull();
  });

  it('is refused with a long endpoint or bad keys', async () => {
    const long = `${own}/${'u'.repeat(1000)}`;
    await expect(registerPush({ endpoint: long, ...phone.keys }, ORIGIN)).rejects.toThrow('Bad endpoint');
    await expect(registerPush({ ...phone.keys }, ORIGIN)).rejects.toThrow('Bad endpoint');
    const bad = { endpoint: endpoint(), p256dh: 'x', auth: 'y' };
    await expect(registerPush(bad, ORIGIN)).rejects.toThrow('Bad push keys');
    await expect(registerPush({ endpoint: endpoint() }, ORIGIN)).rejects.toThrow('Bad push keys');
    await expect(removePush({})).rejects.toThrow('Bad endpoint');
  });

  it('is told when this Mac cannot reach the server', async () => {
    answer = () => new Response('', { status: 503 });
    expect((await register()).body).toEqual({ ok: true, reachable: false });
    await server.stop(true);
    expect((await register()).body).toEqual({ ok: true, reachable: false });
  });
});

it('headline leads with the first line of the result', () => {
  expect(headline('\n## **Backup done**: 3 files\nmore', 'Backup')).toBe('Backup done: 3 files');
  expect(headline('- 2 PRs merged', 'Job')).toBe('2 PRs merged');
  expect(headline('  \n', 'Backup')).toBe('Backup');
  expect(headline('x'.repeat(100), 'Job')).toHaveLength(80);
});
