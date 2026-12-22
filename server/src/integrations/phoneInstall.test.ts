import { describe, expect, it } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type Adb, openPort, phoneInstaller, phoneSerial } from './phoneInstall.js';

const PHONE = '192.0.2.7';
const SERIAL = `${PHONE}:5555`;

// A fake phone behind a fake adb. `link` is what adb connect prints, `install` what adb install prints.
function phone(o: { version?: number; code?: number } = {}) {
  const dist = mkdtempSync(path.join(tmpdir(), 'phone-install-'));
  const p = {
    version: o.version ?? 5,
    link: `connected to ${SERIAL}`,
    state: 'device\n',
    install: 'Success\n',
    calls: [] as string[],
    limits: [] as number[],
    notes: [] as string[],
    timers: [] as { fn: () => void; ms: number }[],
    address: PHONE as unknown,
    enabled: true,
    building: false,
    code: 0,
    build(code: number) {
      p.code = code;
      writeFileSync(path.join(dist, 'AgentView.apk'), 'apk');
      writeFileSync(path.join(dist, 'AgentView.json'), JSON.stringify({ versionCode: code }));
    },
    // Runs the waiting retry, as its timer would.
    async next() {
      p.timers.shift()?.fn();
      await Bun.sleep(5);
    },
  };
  p.build(o.code ?? 9);
  const adb: Adb = async (args, limit) => {
    const call = args.join(' ');
    p.calls.push(call);
    p.limits.push(limit);
    if (args[0] === 'connect') return { ok: true, out: p.link };
    if (call.includes('get-state')) return { ok: p.state === 'device\n', out: p.state };
    if (call.includes('dumpsys')) return { ok: true, out: p.version ? `  versionCode=${p.version} minSdk=31\n` : '' };
    if (call.includes('install')) {
      const ok = p.install.startsWith('Success');
      if (ok) p.version = p.code;
      return { ok, out: p.install };
    }
    return { ok: true, out: '' };
  };
  const installer = () =>
    phoneInstaller({
      adb,
      address: () => p.address,
      dist,
      state: path.join(dist, 'apk-phone.json'),
      enabled: () => p.enabled,
      building: () => p.building,
      notify: (title, body) => p.notes.push(`${title}: ${body}`),
      later: (fn, ms) => p.timers.push({ fn, ms }),
    });
  const installs = () => p.calls.filter((c) => c.includes(' install '));
  return Object.assign(p, { installer, installs, adb });
}

describe('phone install over adb', () => {
  it('installs a newer build on the configured phone only, reads it back and disconnects', async () => {
    const p = phone();
    await p.installer().start();
    expect(p.version).toBe(9);
    expect(p.installs()).toHaveLength(1);
    expect(p.installs()[0]).toStartWith(`-s ${SERIAL} install -r `);
    expect(p.calls.every((c) => c.startsWith(`-s ${SERIAL} `) || /^(dis)?connect 192\.0\.2\.7:5555$/.test(c))).toBe(
      true,
    );
    expect(p.calls.at(-1)).toBe(`disconnect ${SERIAL}`);
    expect(p.limits.every((ms) => ms > 0)).toBe(true);
    expect([p.notes, p.timers]).toEqual([[], []]);
  });

  it('leaves the same or a newer version alone, and does not ask again after a restart', async () => {
    for (const version of [9, 12]) {
      const p = phone({ version });
      await p.installer().start();
      expect(p.installs()).toEqual([]);
      expect(p.calls.at(-1)).toBe(`disconnect ${SERIAL}`);
      const before = p.calls.length;
      await p.installer().start();
      expect(p.calls).toHaveLength(before);
    }
  });

  it('tries an offline phone again at a slow pace, silently and not for ever', async () => {
    const p = phone();
    p.link = '';
    await p.installer().start();
    const waits: number[] = [];
    while (p.timers.length && waits.length < 200) {
      waits.push(p.timers[0].ms / 60_000);
      await p.next();
    }
    expect(waits.slice(0, 4)).toEqual([5, 15, 60, 60]);
    expect(waits).toHaveLength(73);
    expect(p.notes).toEqual([]);
    expect(p.calls.filter((c) => c.startsWith('disconnect'))).toHaveLength(74);
  });

  it('installs a missed build when the phone is back, also after a restart', async () => {
    const p = phone();
    p.link = '';
    await p.installer().start();
    p.link = `already connected to ${SERIAL}`;
    await p.next();
    expect(p.version).toBe(9);
    const q = phone();
    q.link = '';
    await q.installer().start();
    q.link = `connected to ${SERIAL}`;
    await q.installer().start();
    expect(q.version).toBe(9);
  });

  it('drops the retry of an older build when a new one is ready', async () => {
    const p = phone();
    p.link = '';
    const i = p.installer();
    await i.start();
    p.build(10);
    p.link = `connected to ${SERIAL}`;
    await i.start();
    expect(p.version).toBe(10);
    const before = p.calls.length;
    await p.next();
    expect(p.calls).toHaveLength(before);
  });

  it('says once per build what to do when the port is closed or the key is not accepted', async () => {
    for (const [link, state] of [
      [`failed to connect to '${SERIAL}': Connection refused`, 'device\n'],
      [`failed to authenticate to ${SERIAL}`, 'device\n'],
      [`connected to ${SERIAL}`, 'error: device unauthorized.'],
    ]) {
      const p = phone();
      Object.assign(p, { link, state });
      await p.installer().start();
      await p.next();
      await p.installer().start();
      expect(p.notes).toHaveLength(1);
      expect(p.notes[0]).toContain('Turn on Wireless debugging on Wi-Fi');
      expect(p.calls.at(-1)).toBe(`disconnect ${SERIAL}`);
      p.build(10);
      await p.installer().start();
      expect(p.notes).toHaveLength(2);
    }
  });

  it('reports a refused install or another signing key once, never uninstalls and does not repeat it', async () => {
    for (const why of ['INSTALL_FAILED_UPDATE_INCOMPATIBLE', 'INSTALL_FAILED_VERIFICATION_FAILURE']) {
      const p = phone();
      p.install = `adb: failed to install AgentView.apk: Failure [${why}: x]`;
      await p.installer().start();
      await p.installer().start();
      expect(p.installs()).toHaveLength(1);
      expect(p.notes).toHaveLength(1);
      expect(p.timers).toEqual([]);
      expect(p.calls.at(-1)).toBe(`disconnect ${SERIAL}`);
      expect(p.calls.join('\n')).not.toContain('uninstall');
    }
  });

  it('tries again when the connection drops during the install', async () => {
    const p = phone();
    p.install = 'adb: device offline';
    await p.installer().start();
    expect(p.timers).toHaveLength(1);
    expect(p.notes).toEqual([]);
    expect(p.calls.at(-1)).toBe(`disconnect ${SERIAL}`);
  });

  it('waits for a running build, and calls no adb when off or without a usable address', async () => {
    const p = phone();
    p.building = true;
    await p.installer().start();
    expect([p.calls.length, p.timers.length]).toEqual([0, 1]);
    p.building = false;
    await p.next();
    expect(p.version).toBe(9);
    for (const over of [{ enabled: false }, { address: '' }, { address: '127.0.0.1' }, { address: 'emulator-5554' }]) {
      const off = Object.assign(phone(), over);
      await off.installer().start();
      expect([off.calls, off.timers]).toEqual([[], []]);
    }
  });

  it('accepts only the address of another device', () => {
    expect(phoneSerial(` ${PHONE}:5555 `)).toBe(SERIAL);
    expect(phoneSerial('phone.example.net')).toBe('phone.example.net:5555');
    for (const bad of [
      '',
      undefined,
      '-s',
      '999.1.1.1',
      'localhost',
      '127.0.0.1:5555',
      '0.0.0.0',
      'a.b;ls',
      `${PHONE}:5554`,
    ])
      expect(phoneSerial(bad)).toBeNull();
  });
});

describe('opening port 5555 again', () => {
  const wifi = '198.51.100.4:41234';
  const ready = async () => undefined;

  it('pairs, opens the port, checks it on the configured address and disconnects both', async () => {
    const calls: string[] = [];
    const adb: Adb = async (args) => {
      calls.push(args.join(' '));
      const out = { pair: 'Successfully paired to x', connect: `connected to ${args[1]}` }[args[0]];
      return { ok: true, out: out ?? (args.includes('get-state') ? 'device' : '') };
    };
    const pair = { address: '198.51.100.4:40000', code: '123456' };
    expect(await openPort(adb, { address: wifi, pair, phone: PHONE }, ready)).toBeNull();
    expect(calls).toEqual([
      'pair 198.51.100.4:40000 123456',
      `connect ${wifi}`,
      `-s ${wifi} get-state`,
      `-s ${wifi} tcpip 5555`,
      `connect ${SERIAL}`,
      `-s ${SERIAL} get-state`,
      `disconnect ${wifi}`,
      `disconnect ${SERIAL}`,
    ]);
  });

  it('says what went wrong and still disconnects', async () => {
    const p = phone();
    p.link = 'failed to connect';
    expect(await openPort(p.adb, { address: wifi, phone: PHONE }, ready)).toContain('must pair first');
    expect(p.calls.slice(-2)).toEqual([`disconnect ${wifi}`, `disconnect ${SERIAL}`]);
    expect(await openPort(p.adb, { address: 'nonsense' }, ready)).toContain('<ip>:<port>');
  });
});
