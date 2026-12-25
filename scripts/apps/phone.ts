// The phone app: the debug build on this worktree's emulator, reached through its test connection.
import path from 'node:path';
import { freePort, local, testPort } from './address';
import { adb, SDK, serialOf } from './emulator';
import { isAlive, run, until } from './processes';
import { buildOf, type Launched, REPO, save } from './state';

const PKG = 'no.pradhan.agentview.native';
const ACTIVITY = `${PKG}/no.pradhan.agentview.nativeapp.MainActivity`;
// Its port on the emulator (android/app/src/debug/kotlin/.../bridge/Bridge.kt).
const ON_DEVICE = 7779;

export async function buildPhone(): Promise<string> {
  const java = process.env.JAVA_HOME || '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home';
  const dir = path.join(REPO, 'android');
  await run(['./gradlew', '-q', 'assembleDebug'], 1200, dir, { JAVA_HOME: java, ANDROID_HOME: SDK });
  return path.join(dir, 'app/build/outputs/apk/debug/app-debug.apk');
}

const VIEWS: Record<string, string> = { home: 'assistant', chat: 'agents', files: 'explorer' };
const SAME_VIEWS = 'sessions tasks meetings wiki jobs board projects changes github terminal tools'.split(' ');
const PAGES = 'sketches travel finance usage deploy mcp settings memory'.split(' ');

// The Mac's names for the pages, as links the phone app opens (Tabs.kt, viewPlace). A chat's id has a digit, and any
// other name is a typing mistake: the phone would show Sessions for it.
export function phoneLink(name: string): string {
  if (PAGES.includes(name)) return `agentview://open?page=${name}`;
  const view = VIEWS[name] ?? (SAME_VIEWS.includes(name) ? name : undefined);
  if (view) return `agentview://open?view=${view}`;
  if (/\d/.test(name)) return `agentview://open?chat=${encodeURIComponent(name)}`;
  const all = [...Object.keys(VIEWS), ...SAME_VIEWS, ...PAGES];
  throw new Error(`no page ${name} on the phone. Pages: ${all.join(', ')}`);
}

export async function phoneBridge(port: number, word: string, body = ''): Promise<string> {
  const res = await fetch(`${local(port)}/${word}`, { method: 'POST', body, signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${word}: ${text}`);
  return text;
}

const answers = (port: number) =>
  phoneBridge(port, 'read').then(
    () => true,
    () => false,
  );

// The emulator's shell reads the line again, so each word is quoted for it.
const quoted = (words: string[]) => words.map((w) => `'${w.replaceAll("'", `'\\''`)}'`).join(' ');

// Installs the build unless the emulator has it, and brings the app to the front, on `page` when one is named.
export async function openPhone(launched: Launched, serial: string, apk: string, stub: number, page?: string) {
  const link = page && phoneLink(page);
  const build = await buildOf(apk);
  const bridge = launched.phone?.bridge ?? (await freePort());
  if (launched.phone?.build !== build) {
    await adb(serial, ['install', '-r', '-d', '-g', apk], 180);
    launched.phone = { bridge, build };
    save(launched);
  }
  await startPhone(serial, bridge, stub, link);
  return bridge;
}

export async function startPhone(serial: string, bridge: number, stub: number, link?: string) {
  await adb(serial, ['reverse', `tcp:${testPort(stub)}`, `tcp:${stub}`]);
  await adb(serial, ['forward', `tcp:${testPort(bridge)}`, `tcp:${ON_DEVICE}`]);
  // From here on a crash is this start's. One before it stays in the log until then, for Drive to tell.
  await adb(serial, ['logcat', '-b', 'crash', '-c']);
  const to = link ? ['-a', 'android.intent.action.VIEW', '-d', link] : [];
  const start = ['am', 'start', '-W', '-n', ACTIVITY, '--es', 'origin', `http://localhost:${stub}`, ...to];
  const said = await adb(serial, ['shell', quoted(start)]);
  // am says so and still ends well.
  if (/^Error/m.test(said)) throw new Error(`the phone app did not start: ${said.trim()}`);
  await until('the phone app', 30, () => answers(bridge));
}

export const killPhone = (serial: string) => adb(serial, ['shell', 'am', 'force-stop', PKG]);

// Takes the app off with its data. The next launch installs it with its permissions, which clearing would take away.
export async function clearPhone(launched: Launched) {
  const { emulator, phone } = launched;
  delete launched.phone;
  save(launched);
  if (phone && isAlive(emulator)) await adb(serialOf(emulator.port), ['uninstall', PKG]);
}

// The app's first crash since it was started: its message and the calls that led to it.
export const phoneCrash = async (serial: string) =>
  crashIn(await adb(serial, ['logcat', '-b', 'crash', '-d', '-v', 'raw']));

// Android's crash log holds every app's.
export function crashIn(log: string): string {
  const crashes = log.split(/^(?=FATAL EXCEPTION)/m);
  return crashes.find((c) => c.includes(`Process: ${PKG},`))?.trim() ?? '';
}
