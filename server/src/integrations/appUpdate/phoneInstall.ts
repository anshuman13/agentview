import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { exec, type ExecError } from '../../../../shared/node/exec.js';
import { readJsonSync, writeJsonSync } from '../../../../shared/node/json.js';
import { STATE_DIR } from '../../config.js';
import { log } from '../../log.js';
import { loadSettings } from '../../settings.js';
import { phoneApp } from './apkBuild.js';
import { REPO } from './buildJob.js';
import { notice, post } from '../notify.js';

const PKG = 'no.pradhan.agentview.native';
const PORT = 5555;
const MIN = 60_000;
const CALL = 30_000;
const INSTALL = 5 * MIN;

export type Adb = (args: string[], limit: number) => Promise<{ ok: boolean; out: string }>;

const adbPath = path.join(phoneApp.sdk, 'platform-tools/adb');

// adb connect exits with 0 when it fails, so callers read the text too.
export const adb: Adb = (args, limit) =>
  exec(adbPath, args, { timeout: limit }).then(
    (r) => ({ ok: true, out: r.stdout + r.stderr }),
    (e: ExecError) => ({ ok: false, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }),
  );

// The phone's own address, always on port 5555. An emulator listens on loopback, so that is refused.
export function phoneSerial(address: unknown) {
  const host = typeof address === 'string' ? address.trim().replace(/:5555$/, '') : '';
  const name = /^(?=.*[a-z])[a-z\d-]+(\.[a-z\d-]+)+$/i.test(host);
  if (!name && !net.isIPv4(host)) return null;
  return /^(127\.|0\.)|(^|\.)localhost$/i.test(host) ? null : `${host}:${PORT}`;
}

type Reach = 'ready' | 'offline' | 'closed' | 'refused';

async function connect(run: Adb, serial: string): Promise<Reach> {
  const { out } = await run(['connect', serial], CALL);
  if (/connection refused/i.test(out)) return 'closed';
  if (/authenticat|unauthorized/i.test(out)) return 'refused';
  if (!/connected to/i.test(out)) return 'offline';
  const state = await run(['-s', serial, 'get-state'], CALL);
  if (/unauthorized/i.test(state.out)) return 'refused';
  return state.ok && state.out.trim() === 'device' ? 'ready' : 'offline';
}

type Outcome = { end: 'installed' | 'failed' | 'retry'; tell?: { title: string; body: string } };

const HELP =
  'Then run on the Mac that builds the app: bun scripts/phone-adb.ts <address on the Wireless debugging page>. The install follows within an hour.';
const failed = (body: string): Outcome => ({
  end: 'failed',
  tell: { title: 'The phone app update could not be installed over adb', body },
});

async function installed(run: Adb, serial: string) {
  const { ok, out } = await run(['-s', serial, 'shell', 'dumpsys', 'package', PKG], CALL);
  if (!ok) return null;
  return Number(/versionCode=(\d+)/.exec(out)?.[1] ?? 0);
}

async function update(run: Adb, serial: string, apk: string, code: number): Promise<Outcome> {
  const before = await installed(run, serial);
  if (before === null) return { end: 'retry' };
  // A phone without the app is the wrong phone, or its owner removed it.
  if (!before) return failed('Mekk is not installed on the phone at the configured address.');
  if (before >= code) return { end: 'installed' };
  const { ok, out } = await run(['-s', serial, 'install', '-r', apk], INSTALL);
  const why = /INSTALL_[A-Z_]+/.exec(out)?.[0];
  if (why === 'INSTALL_FAILED_UPDATE_INCOMPATIBLE')
    return failed('The installed app is signed with another key. Nothing was removed from the phone.');
  if (why || /\bFailure\b/.test(out)) return failed(`Android refused it: ${why ?? 'no reason given'}.`);
  if (!ok) return { end: 'retry' };
  const after = await installed(run, serial);
  if (after === null) return { end: 'retry' };
  return after >= code
    ? { end: 'installed' }
    : failed(`The phone still has version ${after} after installing ${code}.`);
}

async function attempt(run: Adb, serial: string, apk: string, code: number): Promise<Outcome> {
  try {
    const reach = await connect(run, serial);
    if (reach === 'ready') return await update(run, serial, apk, code);
    if (reach === 'offline') return { end: 'retry' };
    const why =
      reach === 'closed'
        ? 'The phone answers, but port 5555 is closed.'
        : "The phone does not accept this Mac's adb key.";
    return {
      end: 'retry',
      tell: { title: 'Turn on Wireless debugging on Wi-Fi to update the phone app', body: `${why} ${HELP}` },
    };
  } finally {
    await run(['disconnect', serial], CALL);
  }
}

type InstallDeps = {
  adb: Adb;
  address: () => unknown;
  dist: string;
  state: string;
  enabled: () => boolean;
  building: () => boolean;
  notify: (title: string, body: string) => unknown;
  later: (fn: () => void, ms: number) => unknown;
};

// The build this Mac last handled, and whether its one notification went out.
type State = { versionCode?: number; end?: 'installed' | 'failed'; told?: boolean };

// 5 and 15 minutes after a missed install, then hourly for three days. A new build or a server start begins again.
const WAITS = [5 * MIN, 15 * MIN];
const TRIES = 74;

// Installs each phone build this Mac makes over adb. The in-app update needs no adb, but Android's Advanced
// Protection may block it.
export function phoneInstaller(over: Partial<InstallDeps> = {}) {
  const d: InstallDeps = {
    adb,
    address: () => loadSettings().phoneAddress,
    dist: path.join(REPO, 'dist'),
    state: path.join(STATE_DIR, 'apk-phone.json'),
    enabled: () => phoneApp.enabled() && existsSync(adbPath),
    building: phoneApp.building,
    notify: (title, body) => post(title, '', body, notice('failed')),
    later: (fn, ms) => setTimeout(fn, ms).unref(),
    ...over,
  };
  let tries = 0;
  let round = 0;
  let running: Promise<void> = Promise.resolve();

  function again(mine: number, ms: number) {
    d.later(() => {
      if (mine === round) void queue(mine);
    }, ms);
  }

  // The build in dist/, with what was done about it; null without one or when it was handled.
  function waiting() {
    const apk = path.join(d.dist, 'AgentView.apk');
    const code = Number(readJsonSync<{ versionCode?: number }>(path.join(d.dist, 'AgentView.json'), {}).versionCode);
    if (!Number.isSafeInteger(code) || code <= 0 || !existsSync(apk)) return null;
    const saved = readJsonSync<State>(d.state, {});
    if (saved.versionCode !== code) return { apk, code, told: false };
    return saved.end ? null : { apk, code, told: saved.told === true };
  }

  function record({ code, told }: { code: number; told: boolean }, { end, tell }: Outcome) {
    if (tell && !told) d.notify(tell.title, tell.body);
    const state: State = { versionCode: code, told: told || Boolean(tell) };
    if (end !== 'retry') state.end = end;
    writeJsonSync(d.state, state);
    log('apk', `phone install of ${code}: ${end}`);
  }

  async function once(mine: number) {
    const serial = phoneSerial(d.address());
    if (mine !== round || !serial || !d.enabled()) return;
    // A build from before a restart ends without telling this server.
    if (d.building()) return again(mine, MIN);
    const build = waiting();
    if (!build) return;
    const outcome = await attempt(d.adb, serial, build.apk, build.code);
    record(build, outcome);
    if (outcome.end === 'retry' && ++tries < TRIES) again(mine, WAITS[tries - 1] ?? 60 * MIN);
  }

  // One at a time: a build that ends during an install waits for it.
  function queue(mine: number) {
    running = running.then(() => once(mine)).catch((err) => log('apk', 'phone install failed', err));
    return running;
  }

  // After a good build, and at server start for an install that was missed.
  function start() {
    tries = 0;
    return queue(++round);
  }

  return { start };
}

// Opens port 5555 again after the phone restarted, given the address on its Wireless debugging page. Returns what
// went wrong, or null when the port answers.
export async function openPort(
  run: Adb,
  o: { address: string; pair?: { address: string; code: string }; phone?: unknown },
  wait: (ms: number) => Promise<unknown> = Bun.sleep,
): Promise<string | null> {
  const [host, port] = o.address.split(':');
  const phone = phoneSerial(o.phone) ?? phoneSerial(host);
  if (!phone || !phoneSerial(host) || !/^\d+$/.test(port ?? '')) return 'The address must look like <ip>:<port>.';
  try {
    if (o.pair) {
      const { out } = await run(['pair', o.pair.address, o.pair.code], CALL);
      if (!/successfully paired/i.test(out)) return `Pairing failed: ${out.trim() || 'no answer'}`;
    }
    const reach = await connect(run, o.address);
    if (reach !== 'ready') return `The phone does not answer on ${o.address} (${reach}). A new Mac must pair first.`;
    const tcpip = await run(['-s', o.address, 'tcpip', String(PORT)], CALL);
    if (!tcpip.ok) return `Could not open port ${PORT}: ${tcpip.out.trim()}`;
    for (let i = 0; i < 5; i++) {
      await wait(2_000);
      if ((await connect(run, phone)) === 'ready') return null;
    }
    return `Port ${PORT} does not answer on ${phone}.`;
  } finally {
    await run(['disconnect', o.address], CALL);
    await run(['disconnect', phone], CALL);
  }
}
