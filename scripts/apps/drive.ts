// Drive: runs steps in the apps that launch opened, both apps at the same time, and says what each step changed.
import { parseArgs } from 'node:util';
import { changes, timeless } from './changes';
import { serialOf } from './emulator';
import { macBridge, macCrash, macLog, startMac } from './mac';
import { killPhone, phoneBridge, phoneCrash, startPhone } from './phone';
import { isAlive, stop } from './processes';
import { type Launched, load } from './state';
import { type App, parseSteps, type Step, STEPS } from './steps';
import { answers, setState, type Write, writesOf } from './stub';
import { Usage } from './usage';

export const USAGE = `usage: apps.ts drive ["<steps for both>"] [--mac "<steps>"] [--phone "<steps>"]
${STEPS}
  steps are parted by ; and a text with a ; in it stands in quotes: 'click "Allow"; type hello; key Enter'`;

// What Drive needs of one running app.
export type Driven = {
  app: App;
  bridge: (word: string, body?: string) => Promise<string>;
  restart: () => Promise<unknown>;
  // The message and stack of a crash since the app was started or, on the Mac, since this call began, or nothing.
  crash: () => Promise<string>;
  connected: () => Promise<boolean>;
  // The stub's own port.
  stub: number;
};

export type Result = {
  step: string;
  seconds: number;
  said: string;
  changes: string[];
  writes: Write[];
  // What the screen still waited for.
  unrest?: string;
  // Why the app's steps end here.
  problem?: string;
};

export function driven(launched: Launched, app: App): Driven {
  const { stub, mac, emulator, phone } = launched;
  if (!isAlive(stub)) throw new Error('the stub does not run, start with: bun scripts/apps.ts launch');
  const ends = `the ${app} app does not run, start it with: bun scripts/apps.ts launch --${app}`;
  if (app === 'mac') {
    if (!mac || !isAlive(mac)) throw new Error([ends, macCrash(macLog())].filter(Boolean).join('\n'));
    // A crash from before this call is not one of its steps'.
    let known = macLog().length;
    return {
      app,
      bridge: (word, body) => macBridge(mac.bridge, word, body),
      restart: async () => {
        await stop(launched.mac);
        known = 0;
        await startMac(launched, mac.build, stub.mac);
      },
      crash: async () => macCrash(macLog().slice(known)),
      connected: () => answers(stub.mac),
      stub: stub.port,
    };
  }
  if (!emulator || !isAlive(emulator) || !phone) throw new Error(ends);
  const serial = serialOf(emulator.port);
  return {
    app,
    bridge: (word, body) => phoneBridge(phone.bridge, word, body),
    restart: async () => {
      await killPhone(serial);
      await startPhone(serial, phone.bridge, stub.phone);
    },
    crash: () => phoneCrash(serial),
    connected: () => answers(stub.phone),
    stub: stub.port,
  };
}

const message = (e: unknown) => (e as Error).message;

// Without the server an app never settles, so there the text has to stay the same for a second, but for a clock.
async function stillOffline(on: Driven): Promise<string> {
  let last = '';
  let since = Date.now();
  for (const end = Date.now() + 8000; Date.now() < end; await Bun.sleep(100)) {
    const now = timeless(await on.bridge('read'));
    if (now !== last) [last, since] = [now, Date.now()];
    if (Date.now() - since >= 1000) return '';
  }
  return 'without a connection, text still changes';
}

// What the screen still waits for, or nothing once it is at rest. An app that was cut off tries again after up to 18 s.
export async function rest(on: Driven, linksAgain: boolean): Promise<string> {
  if (!(await on.connected())) return stillOffline(on);
  for (const end = Date.now() + (linksAgain ? 25_000 : 0); ; ) {
    const waits = await on.bridge('settle').then(() => '', message);
    if (!waits.includes('the server') || Date.now() >= end) return waits;
  }
}

async function act({ act: a }: Step, on: Driven): Promise<string> {
  switch (a.kind) {
    case 'bridge':
      return on.bridge(a.word, a.body);
    case 'state':
      await setState(on.stub, a.state);
      return `the stub is on ${a.state}`;
    case 'restart':
      await on.restart();
      return 'started again';
    default:
      await setState(on.stub, `${a.kind} ${on.app}`);
      return a.kind === 'lose' ? 'the connection is lost' : 'the connection is back';
  }
}

async function one(step: Step, before: string, on: Driven): Promise<[Result, string]> {
  const began = performance.now();
  const sent = (await writesOf(on.stub)).length;
  const result: Result = { step: step.text, seconds: 0, said: '', changes: [], writes: [] };
  let after = before;
  try {
    result.said = await act(step, on);
    const waits = await rest(on, step.act.kind === 'restore' || step.act.kind === 'restart');
    if (waits) result.unrest = waits;
    after = await on.bridge('read');
    result.changes = changes(before, after);
  } catch (e) {
    result.problem = message(e);
  }
  // A crash explains a step that got no answer, and one on another thread leaves the app running.
  const crash = await on.crash().catch(() => '');
  if (crash) result.problem = `the app crashed: ${crash}`;
  const writes = (await writesOf(on.stub)).slice(sent);
  result.writes = writes.filter((w) => w.app === on.app);
  result.seconds = (performance.now() - began) / 1000;
  return [result, after];
}

// The answer to a call's first word. An app that crashed since the last call says so, and how to get it back.
export async function answered(on: Driven, word: string): Promise<string> {
  let dead = '';
  const said = await on.bridge(word).catch((e) => {
    dead = `does not answer (${message(e)})`;
    return '';
  });
  const crash = await on.crash().catch(() => '');
  if (crash) dead = 'crashed before this call';
  if (!dead) return said;
  throw new Error(`${dead}, start it again with: bun scripts/apps.ts launch --${on.app}\n${crash}`.trim());
}

// In their order, up to the first that misses.
export async function runSteps(steps: Step[], on: Driven) {
  const results: Result[] = [];
  let screen = await answered(on, 'read');
  for (const step of steps) {
    const [result, after] = await one(step, screen, on);
    screen = after;
    results.push(result);
    if (result.problem) break;
  }
  return results;
}

const LONGEST_BODY = 600;
function sentLine({ method, path, body, refused }: Write): string {
  const cut = body.length > LONGEST_BODY ? `${body.slice(0, LONGEST_BODY)}…` : body;
  return `sent ${method} ${path}${refused ? ` (refused with ${refused})` : ''} ${cut}`.trim();
}

export function told(app: App, n: number, r: Result): string {
  const lines = [
    r.said,
    ...(r.problem ? [`stopped: ${r.problem}`] : []),
    ...(r.unrest ? [`not at rest: ${r.unrest}`] : []),
    ...(r.problem || r.changes.length ? r.changes : ['no text changed']),
    ...r.writes.map(sentLine),
  ];
  const inside = lines.filter(Boolean).flatMap((line) => line.split('\n'));
  return [`${app} ${n}: ${r.step} (${r.seconds.toFixed(1)} s)`, ...inside.map((line) => `  ${line}`)].join('\n');
}

function plan(args: string[]): [App, Step[]][] {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { mac: { type: 'string' }, phone: { type: 'string' } },
    });
    const both = positionals.join('; ');
    const of = (app: App): [App, Step[]] => [app, parseSteps(app, [both, values[app]].filter(Boolean).join('; '))];
    const steps = [of('mac'), of('phone')].filter(([, s]) => s.length);
    if (!steps.length) throw new Error('no steps');
    return steps;
  } catch (e) {
    throw new Usage(message(e));
  }
}

export async function driveWord(args: string[]): Promise<string> {
  const steps = plan(args);
  const launched = load();
  const apps = steps.map(([app, own]) => ({ app, own, on: driven(launched, app) }));
  const ran = await Promise.all(
    apps.map(async ({ app, own, on }) => {
      const results = await runSteps(own, on).catch((e) => message(e));
      if (typeof results === 'string') return { ok: false, lines: [`${app}: ${results}`] };
      const missed = own.length - results.length;
      const lines = results.map((r, i) => told(app, i + 1, r));
      if (missed) lines.push(`${app}: ${missed} more ${missed === 1 ? 'step' : 'steps'} not done`);
      return { ok: !results.at(-1)?.problem, lines };
    }),
  );
  if (ran.some((r) => !r.ok)) process.exitCode = 1;
  return ran.flatMap((r) => r.lines).join('\n');
}
