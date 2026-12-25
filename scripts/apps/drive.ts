// Drive: runs steps in the apps that launch opened, both apps at the same time, and says what each step changed.
import { parseArgs } from 'node:util';
import { answerOf, newMistakes, type Result, told } from './answer';
import { changes, timeless } from './changes';
import { serialOf } from './emulator';
import { openAfresh, reopenMac } from './launch';
import { macBridge, macCrash, macLog, startMac } from './mac';
import { killPhone, phoneBridge, phoneCrash, startPhone } from './phone';
import { isAlive, stop } from './processes';
import { fileOf, writeSaved } from './saved';
import { type Launched, load, type Start } from './state';
import { type App, parseSteps, type Step, STEPS } from './steps';
import { answers, markOf, setState, writesOf } from './stub';
import { Usage } from './usage';

export const USAGE = `usage: apps.ts drive ["<steps for both>"] [--mac "<steps>"] [--phone "<steps>"] [--save <name>]
${STEPS}
  steps are parted by ; and a text with a ; in it stands in quotes: 'click "Allow"; type hello; key Enter'
  --save opens the apps again as launch did, with empty data, runs the steps there and keeps them for retest`;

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
        await startMac(launched, stub.mac);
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

const waitsOf = (settled: Promise<string>) => settled.then(() => '', message);
const writesBy = async (on: Driven) => (await writesOf(on.stub)).filter((w) => w.app === on.app).length;

// The phone's answer to a tap can take longer than any fixed wait, so it is followed: first the app's requests, then all
// that the stub sent after them. News can make the app write again, which the stub may answer with more.
async function settled(on: Driven): Promise<string> {
  if (on.app === 'mac') return waitsOf(on.bridge('settle'));
  for (let i = 0; ; i++) {
    const asks = await waitsOf(on.bridge('sent'));
    if (asks) return asks;
    const written = await writesBy(on);
    const waits = await waitsOf(on.bridge('settle', await markOf(on.stub)));
    if (waits || i === 2 || (await writesBy(on)) === written) return waits;
  }
}

// What the screen still waits for, or nothing once it is at rest. An app that was cut off tries again after up to 18 s.
export async function rest(on: Driven, linksAgain: boolean): Promise<string> {
  if (!(await on.connected())) return stillOffline(on);
  for (const end = Date.now() + (linksAgain ? 25_000 : 0); ; ) {
    const waits = await settled(on);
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

// The text on the screen and, in a saved run, its layout mistakes.
type Screen = { text: string; layout: string[] };

async function look(on: Driven, saved: boolean): Promise<Screen> {
  const text = await on.bridge('read');
  // Behind a system dialog the phone has no answer, and says so.
  const layout = saved ? await on.bridge('inspect').catch(message) : '';
  return { text, layout: layout.split('\n').filter(Boolean) };
}

async function one(step: Step, before: Screen, on: Driven, saved: boolean): Promise<[Result, Screen]> {
  const began = performance.now();
  const sent = (await writesOf(on.stub)).length;
  const result: Result = { step: step.text, seconds: 0, said: '', changes: [], writes: [] };
  let after = before;
  try {
    result.said = await act(step, on);
    const waits = await rest(on, step.act.kind === 'restore' || step.act.kind === 'restart');
    if (waits) result.unrest = waits;
    after = await look(on, saved);
    result.changes = changes(before.text, after.text);
    result.layout = newMistakes(before.layout, after.layout);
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

async function runFrom(screen: Screen, steps: Step[], on: Driven, saved: boolean) {
  const results: Result[] = [];
  let before = screen;
  for (const step of steps) {
    const [result, after] = await one(step, before, on, saved);
    before = after;
    results.push(result);
    if (result.problem) break;
  }
  return results;
}

// In their order, up to the first that misses.
export const runSteps = async (steps: Step[], on: Driven) =>
  runFrom({ text: await answered(on, 'read'), layout: [] }, steps, on, false);

// The same for a saved run, whose first result is the screen before the steps.
export async function runSaved(steps: Step[], on: Driven): Promise<Result[]> {
  await answered(on, 'read');
  const began = performance.now();
  const unrest = await rest(on, false);
  const screen = await look(on, true);
  const seconds = (performance.now() - began) / 1000;
  const shown = { changes: changes('', screen.text), layout: screen.layout, writes: [] };
  const start: Result = { step: 'the start', seconds, said: '', ...shown, ...(unrest && { unrest }) };
  return [start, ...(await runFrom(screen, steps, on, true))];
}

type Plan = { app: App; steps: Step[] }[];

// One app after the other, each on a new stub: on a shared one, an app would start from what the other's steps left.
export async function runAfresh(launched: Launched, start: Start, plan: Plan) {
  const ran: { app: App; results: Result[] }[] = [];
  const hadMac = isAlive(launched.mac);
  for (const { app, steps } of plan) {
    await openAfresh(launched, start, [app]);
    ran.push({ app, results: await runSaved(steps, driven(launched, app)) });
  }
  // The phone's start closed the Mac app. The answers count also when that does not open again.
  if (plan.length > 1 || (hadMac && plan[0]?.app === 'phone'))
    await reopenMac(launched, start.page).catch((e) => console.error(message(e)));
  return ran;
}

function options(args: string[]): { plan: Plan; save?: string } {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { mac: { type: 'string' }, phone: { type: 'string' }, save: { type: 'string' } },
    });
    if (values.save !== undefined) fileOf(values.save);
    const both = positionals.join('; ');
    const of = (app: App) => ({ app, steps: parseSteps(app, [both, values[app]].filter(Boolean).join('; ')) });
    const plan = [of('mac'), of('phone')].filter(({ steps }) => steps.length);
    if (!plan.length) throw new Error('no steps');
    return { plan, save: values.save };
  } catch (e) {
    throw new Usage(message(e));
  }
}

// `results` are those of the steps alone.
function toldAll(app: App, steps: Step[], results: Result[]): string[] {
  const missed = steps.length - results.length;
  const lines = results.map((r, i) => told(app, i + 1, r));
  if (missed) lines.push(`${app}: ${missed} more ${missed === 1 ? 'step' : 'steps'} not done`);
  if (results.at(-1)?.problem) process.exitCode = 1;
  return lines;
}

async function driveAndSave(launched: Launched, plan: Plan, name: string): Promise<string> {
  const { start } = launched;
  if (!start) throw new Error('nothing to start from, open the apps first with: bun scripts/apps.ts launch');
  const ran = await runAfresh(launched, start, plan);
  const apps = ran.map(({ app, results }, i) => ({
    app,
    steps: plan[i].steps.map((s) => s.text),
    answers: results.map(answerOf),
  }));
  const lines = ran.flatMap(({ app, results }, i) => toldAll(app, plan[i].steps, results.slice(1)));
  // Retest would find the same miss and call it unchanged.
  if (ran.some(({ results }) => results.at(-1)?.problem)) return [...lines, 'not saved: a step missed'].join('\n');
  writeSaved(name, { start, apps });
  return [...lines, `saved, run them again with: bun scripts/apps.ts retest ${name}`].join('\n');
}

export async function driveWord(args: string[]): Promise<string> {
  const { plan, save } = options(args);
  const launched = load();
  if (save) return driveAndSave(launched, plan, save);
  const apps = plan.map(({ app, steps }) => ({ app, steps, on: driven(launched, app) }));
  const ran = await Promise.all(
    apps.map(async ({ app, steps, on }) => {
      const results = await runSteps(steps, on).catch(message);
      if (typeof results !== 'string') return toldAll(app, steps, results);
      process.exitCode = 1;
      return [`${app}: ${results}`];
    }),
  );
  return ran.flat().join('\n');
}
