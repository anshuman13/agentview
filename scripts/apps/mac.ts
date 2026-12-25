// The Mac app: a hidden test copy with its own data folder and bridge, beside the installed one.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { call } from '../desktopBridge';
import { freePort, local, testPort } from './address';
import { isAlive, run, start, stop, until } from './processes';
import { buildOf, DIR, type Launched, REPO, save } from './state';

// In the points of its bridge.
export const WINDOW = { width: 1440, height: 900 };

export async function buildMac(): Promise<string> {
  await run(['./env.sh', 'cargo', 'build'], 1200, path.join(REPO, 'desktop'));
  return path.join(REPO, 'desktop/target/debug/agentview');
}

export const macBridge = (port: number, word: string, body = '') => call(testPort(port), word, body);

const answers = (port: number) =>
  macBridge(port, 'state').then(
    () => true,
    () => false,
  );

function settings(data: string, server: string) {
  if (existsSync(data)) return;
  mkdirSync(data, { recursive: true });
  writeFileSync(path.join(data, 'gpui-settings.json'), JSON.stringify({ theme: 'light', mac: server }));
  writeFileSync(path.join(data, 'gpui-window.json'), JSON.stringify({ x: 40, y: 60, ...WINDOW }));
}

const LOG = path.join(DIR, 'mac.log');
const COPY = path.join(DIR, 'agentview');

// Starts the copy with the data it had. The one before it must be gone.
export async function startMac(launched: Launched, build: string, stub: number): Promise<number> {
  const bridge = launched.mac?.bridge ?? (await freePort());
  const data = path.join(DIR, 'mac');
  settings(data, local(stub));
  const env = {
    AGENTVIEW_SERVER: local(stub),
    AGENTVIEW_DATA_DIR: data,
    AGENTVIEW_BRIDGE_PORT: String(testPort(bridge)),
    AGENTVIEW_HIDDEN: '1',
    // Counts as shown, or the hidden window would hold back what it draws.
    AGENTVIEW_AWAKE: '1',
    // A crash prints its stack into the log.
    RUST_BACKTRACE: '1',
  };
  launched.mac = { ...start([COPY], LOG, env), bridge, build };
  save(launched);
  await until('the Mac app', 30, () => answers(bridge), [launched.mac, LOG]);
  return bridge;
}

// Uses the copy that runs, unless it is an older build.
export async function openMac(launched: Launched, binary: string, stub: number): Promise<number> {
  const build = await buildOf(binary);
  const { mac } = launched;
  if (mac && isAlive(mac) && mac.build === build) {
    await until('the Mac app', 30, () => answers(mac.bridge), [mac, LOG]);
    return mac.bridge;
  }
  await stop(mac);
  // Its own copy, so that a rebuild does not replace the one that runs. macOS can stop a program whose file was
  // written over, so the old one is removed first. -c shares the data on disk.
  rmSync(COPY, { force: true });
  await run(['cp', '-c', binary, COPY], 60);
  return startMac(launched, build, stub);
}

// What this run of the app printed.
export const macLog = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8') : '');

// Of the first panic in a log: its message, then the calls that led to it. Later ones only follow from it.
export function macCrash(log: string): string {
  const lines = log.split('\n');
  const at = lines.findIndex((line) => / panicked at /.test(line));
  return at < 0
    ? ''
    : lines
        .slice(at, at + 60)
        .join('\n')
        .trim();
}
