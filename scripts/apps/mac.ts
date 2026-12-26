// The Mac app: a test copy, hidden unless asked for, with its own data folder and bridge, beside the installed one.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { call } from '../desktopBridge';
import { freePort, local, testPort } from './address';
import { isAlive, run, start, stop, until } from './processes';
import { DIR, type Launched, REPO, save, sourceHash } from './state';

// In the points of its bridge.
export const WINDOW = { width: 1440, height: 900 };

const LOG = path.join(DIR, 'mac.log');
const DATA = path.join(DIR, 'mac');
const COPY = path.join(DIR, 'agentview');
const NEWER = `${COPY}.new`;
const DESKTOP = path.join(REPO, 'desktop');

// What the app is compiled from: its own files, and those it takes in from elsewhere.
async function source(): Promise<string> {
  const from = ['desktop', 'docs/design', 'shared/fixtures'];
  const files = await run(['git', 'ls-files', '-z', '-co', '--exclude-standard', '--', ...from], 60, REPO);
  return sourceHash(REPO, files.split('\0').filter(Boolean));
}

// All worktrees compile into one folder, and scripts/one-compile.sh notes there which one did so last.
function isOurs(): boolean {
  const note = path.join(DESKTOP, 'target/.built-from');
  return !existsSync(note) || readFileSync(note, 'utf8').trim() === realpathSync(DESKTOP);
}

// Compiles unless the copy has the same source already, and answers with the hash of that source. The binary itself
// tells nothing: after another worktree's compile the same source gives other bytes.
export async function buildMac(launched: Launched): Promise<string> {
  const build = await source();
  rmSync(NEWER, { force: true });
  if (launched.copy === build && existsSync(COPY)) return build;
  for (let i = 0; i < 3; i++) {
    await run(['./env.sh', 'cargo', 'build'], 1200, DESKTOP);
    // Its own copy, so that a rebuild does not replace the one that runs. -c shares the data on disk.
    rmSync(NEWER, { force: true });
    if (isOurs()) await run(['cp', '-c', path.join(DESKTOP, 'target/debug/agentview'), NEWER], 60);
    if (isOurs() && existsSync(NEWER)) return build;
  }
  throw new Error('other worktrees kept compiling the Mac app in between, try again');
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

// Starts the copy with the data it had. The one before it must be gone.
export async function startMac(launched: Launched, stub: number): Promise<number> {
  const bridge = launched.mac?.bridge ?? (await freePort());
  settings(DATA, local(stub));
  const env = {
    AGENTVIEW_SERVER: local(stub),
    AGENTVIEW_DATA_DIR: DATA,
    AGENTVIEW_BRIDGE_PORT: String(testPort(bridge)),
    ...(!launched.shown && { AGENTVIEW_HIDDEN: '1' }),
    // Counts as shown, or the hidden window would hold back what it draws.
    AGENTVIEW_AWAKE: '1',
    // A crash prints its stack into the log.
    RUST_BACKTRACE: '1',
  };
  launched.mac = { ...start([COPY], LOG, env), bridge };
  save(launched);
  await until('the Mac app', 30, () => answers(bridge), [launched.mac, LOG]);
  return bridge;
}

// Uses the copy that runs, unless it is an older build. `build` is what buildMac answered.
export async function openMac(launched: Launched, build: string, stub: number): Promise<number> {
  const { mac } = launched;
  if (mac && isAlive(mac) && launched.copy === build) {
    await until('the Mac app', 30, () => answers(mac.bridge), [mac, LOG]);
    return mac.bridge;
  }
  await stop(mac);
  // Moved into place: macOS can stop a program whose file was written over.
  if (existsSync(NEWER)) renameSync(NEWER, COPY);
  launched.copy = build;
  save(launched);
  return startMac(launched, stub);
}

// Ends the copy and removes its data. It no longer counts as launched.
export async function clearMac(launched: Launched) {
  await stop(launched.mac);
  delete launched.mac;
  save(launched);
  rmSync(LOG, { force: true });
  rmSync(DATA, { recursive: true, force: true });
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
