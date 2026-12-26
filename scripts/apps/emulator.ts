// The emulator of this worktree. All worktrees share one virtual phone, made on first use and started from its saved
// state without writing to it, so several can run at once. Android refuses that for a phone that is open for writing, as
// `avn` in docs/macs.md is, so it has a folder of its own.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isFree, testSerial } from './address';
import { isAlive, type Proc, procOf, run, start, stop, until } from './processes';
import { CACHE, DIR, type Launched, save } from './state';

export const SDK = '/opt/homebrew/share/android-commandlinetools';
const AVDS = path.join(CACHE, 'avd');
const READY = path.join(AVDS, 'ready');
const MAKING = path.join(AVDS, 'making.json');
const SNAPSHOT = 'default_boot';

export const serialOf = (port: number) => testSerial(`emulator-${port}`);

export const adb = (serial: string, args: string[], seconds = 60) =>
  run([path.join(SDK, 'platform-tools/adb'), '-s', testSerial(serial), ...args], seconds);

// An emulator takes an even port and the one after it. The first pair is left to an emulator started by hand.
async function freePair(): Promise<number> {
  for (let port = 5556; port <= 5584; port += 2) {
    if ((await isFree(port)) && (await isFree(port + 1))) return port;
  }
  throw new Error('no free port for an emulator from 5556 to 5585');
}

async function boot(launched: Launched, more: string[]): Promise<string> {
  const port = await freePair();
  const log = path.join(DIR, 'emulator.log');
  const flags = [
    ...(launched.shown ? [] : ['-no-window']),
    '-no-audio',
    '-no-boot-anim',
    '-no-snapshot-save',
    '-cores',
    '2',
  ];
  const cmd = [path.join(SDK, 'emulator/emulator'), '-avd', 'mekk', '-port', String(port), ...flags, ...more];
  const env = { ANDROID_AVD_HOME: AVDS, ANDROID_SDK_ROOT: SDK, ANDROID_HOME: SDK };
  launched.emulator = { ...start(cmd, log, env), port };
  // The app went with the emulator before it.
  delete launched.phone;
  save(launched);
  await booted(launched.emulator);
  return serialOf(port);
}

const booted = (emulator: Proc & { port: number }) =>
  until(
    'the emulator',
    240,
    () =>
      adb(serialOf(emulator.port), ['shell', 'getprop', 'sys.boot_completed'], 10).then(
        (out) => out.trim() === '1',
        () => false,
      ),
    [emulator, path.join(DIR, 'emulator.log')],
  );

function newestImage(): string {
  const found = [
    ...new Bun.Glob('system-images/android-*/google_apis/arm64-v8a').scanSync({ cwd: SDK, onlyFiles: false }),
  ];
  const image = found.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
  if (!image) throw new Error(`no Android system image (google_apis, arm64-v8a) in ${SDK}/system-images`);
  return image;
}

function writePhone() {
  const [home, image] = [path.join(AVDS, 'mekk.avd'), newestImage()];
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true });
  const target = image.split('/')[1];
  writeFileSync(path.join(AVDS, 'mekk.ini'), `path=${home}\ntarget=${target}\n`);
  // A Pixel 7.
  const config = {
    'abi.type': 'arm64-v8a',
    'disk.dataPartition.size': '6G',
    'hw.cpu.arch': 'arm64',
    'hw.cpu.ncore': '2',
    'hw.keyboard': 'no',
    'hw.lcd.density': '420',
    'hw.lcd.height': '2400',
    'hw.lcd.width': '1080',
    'hw.mainKeys': 'no',
    'hw.ramSize': '2G',
    'image.sysdir.1': `${image}/`,
    'tag.id': 'google_apis',
    target,
    'vm.heapSize': '228M',
  };
  const lines = Object.entries(config).map(([key, value]) => `${key}=${value}\n`);
  writeFileSync(path.join(home, 'config.ini'), lines.join(''));
}

async function makePhone(launched: Launched) {
  console.error('phone: making the virtual phone, this takes a few minutes the first time');
  // One that an earlier try left.
  await stop(launched.emulator);
  writePhone();
  const serial = await boot(launched, ['-no-snapshot-load']);
  await adb(serial, ['shell', 'svc power stayon true && wm dismiss-keyguard']);
  const said = await adb(serial, ['emu', 'avd', 'snapshot', 'save', SNAPSHOT], 120);
  if (!/^OK/m.test(said)) throw new Error(`the virtual phone's state was not saved: ${said.trim()}`);
  await stop(launched.emulator);
  writeFileSync(READY, '');
}

// One launch makes it, and any other waits for that one.
async function phoneMade(launched: Launched) {
  mkdirSync(AVDS, { recursive: true });
  while (!existsSync(READY)) {
    if (existsSync(MAKING) && isAlive(JSON.parse(readFileSync(MAKING, 'utf8')))) {
      await Bun.sleep(1000);
      continue;
    }
    writeFileSync(MAKING, JSON.stringify(procOf(process.pid)));
    await makePhone(launched);
  }
}

export async function openEmulator(launched: Launched): Promise<string> {
  await phoneMade(launched);
  if (!isAlive(launched.emulator)) return boot(launched, ['-read-only']);
  await booted(launched.emulator);
  return serialOf(launched.emulator.port);
}
