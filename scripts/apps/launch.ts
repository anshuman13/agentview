// Launch: compiles what changed and opens the Mac app, the phone app or both on one stub, or uses what still runs.
import { mkdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { local } from './address';
import { openEmulator } from './emulator';
import { buildMac, clearMac, macBridge, openMac } from './mac';
import { buildPhone, clearPhone, openPhone, phoneBridge, phoneLink } from './phone';
import { isAlive, stop } from './processes';
import { DIR, forget, type Launched, load, type Start, save } from './state';
import type { App } from './steps';
import { openStub, setState } from './stub';
import { Usage } from './usage';

export const USAGE = `usage: apps.ts launch [page or chat id] [--mac] [--phone] [--show] [--state "<stub state>"]...
       apps.ts launch stop
  a stub state is a path under /stub and its body: "build working", "fail?path=/api/cmd no", "fail off", "lose phone"`;

export function options(args: string[]) {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        mac: { type: 'boolean' },
        phone: { type: 'boolean' },
        show: { type: 'boolean', default: false },
        state: { type: 'string', multiple: true, default: [] },
      },
    });
    if (positionals.length > 1) throw new Error('one page or chat at a time');
    const both = !values.mac && !values.phone;
    const start = { page: positionals[0], states: values.state };
    return { start, show: values.show, mac: both || !!values.mac, phone: both || !!values.phone };
  } catch (e) {
    throw new Usage((e as Error).message);
  }
}

export async function stopAll(launched: Launched): Promise<string> {
  const names = ['stub', 'mac', 'emulator'] as const;
  const were = await Promise.all(names.map((name) => stop(launched[name])));
  const stopped = names.filter((_, i) => were[i]).map((name) => `${name} (pid ${launched[name]?.pid})`);
  return stopped.length ? `stopped ${stopped.join(', ')}` : 'nothing was running';
}

// What the screen still waits for, when it did not come to rest.
const unrest = (settled: Promise<string>) =>
  settled.then(
    () => '',
    (e: Error) => `, not at rest: ${e.message}`,
  );

export async function launchWord(args: string[]): Promise<string> {
  const { mac, phone, show, start } = options(args);
  const launched = load();
  if (start.page === 'stop') {
    const said = await stopAll(launched);
    forget();
    return said;
  }
  // A window that was started hidden cannot be shown later.
  if (show && !launched.shown) {
    await Promise.all([stop(launched.mac), stop(launched.emulator)]);
    launched.shown = true;
  }
  return openApps(launched, start, [...(mac ? ['mac' as const] : []), ...(phone ? ['phone' as const] : [])]);
}

// Only these apps, on a new stub and with empty data, so that the same start shows the same screens.
export async function openAfresh(launched: Launched, start: Start, apps: App[]): Promise<string> {
  await Promise.all([stop(launched.stub), clearMac(launched), clearPhone(launched)]);
  return openApps(launched, start, apps);
}

// The Mac app again after another app's fresh start closed it, on the stub as it is now.
export async function reopenMac(launched: Launched, page?: string) {
  await openApps(launched, { states: [] }, ['mac']);
  if (page && launched.mac) await macBridge(launched.mac.bridge, 'open', page);
}

async function openApps(launched: Launched, { page, states: asked }: Start, apps: App[]): Promise<string> {
  const [mac, phone] = [apps.includes('mac'), apps.includes('phone')];
  // The chats with a build on the engine are not in an idle stub's list.
  const states = page && /^b\d$/.test(page) && !asked.includes('builds') ? ['builds', ...asked] : asked;
  // A name the phone does not know is said before anything compiles.
  if (phone && page) phoneLink(page);
  const began = performance.now();
  mkdirSync(DIR, { recursive: true });
  const at = page ? ` on ${page}` : '';

  const ready = (async () => {
    const earlier = isAlive(launched.stub) ? launched.start : undefined;
    const ports = await openStub(launched);
    for (const state of states) await setState(ports.port, state);
    launched.start = { page: page ?? earlier?.page, states: [...(earlier?.states ?? []), ...states] };
    save(launched);
    return ports;
  })();
  const onMac = async () => {
    const [stub, build] = await Promise.all([ready, buildMac(launched)]);
    const bridge = await openMac(launched, build, stub.mac);
    if (page) await macBridge(bridge, 'open', page);
    const rest = await unrest(macBridge(bridge, 'settle'));
    return `mac    pid ${launched.mac?.pid}, open${at}${rest}: AGENTVIEW_BRIDGE_PORT=${bridge} bun scripts/desktop.ts read`;
  };
  const onPhone = async () => {
    const [stub, apk, serial] = await Promise.all([ready, buildPhone(), openEmulator(launched)]);
    const bridge = await openPhone(launched, serial, apk, stub.phone, page);
    const rest = await unrest(phoneBridge(bridge, 'settle'));
    return `phone  ${serial}, pid ${launched.emulator?.pid}, open${at}${rest}: curl ${local(bridge)}/read`;
  };

  const opened = await Promise.allSettled([ready, ...(mac ? [onMac()] : []), ...(phone ? [onPhone()] : [])]);
  const problems = opened.flatMap((o) => (o.status === 'rejected' ? [(o.reason as Error).message] : []));
  const lines = opened.flatMap((o) => (o.status === 'fulfilled' ? [o.value] : []));
  const said = lines.map((line) =>
    typeof line === 'string' ? line : `stub   pid ${launched.stub?.pid}: ${local(line.port)}`,
  );
  // Both apps fail with the stub's own message.
  if (problems.length) throw new Error([...said, ...new Set(problems)].join('\n'));
  return [...said, `ready in ${((performance.now() - began) / 1000).toFixed(1)} s`].join('\n');
}
