// Launch: compiles what changed and opens the Mac app, the phone app or both on one stub, or uses what still runs.
import { mkdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { local } from './address';
import { openEmulator } from './emulator';
import { buildMac, macBridge, openMac } from './mac';
import { buildPhone, openPhone, phoneBridge, phoneLink } from './phone';
import { stop } from './processes';
import { DIR, forget, type Launched, load } from './state';
import { openStub, setState } from './stub';
import { Usage } from './usage';

export const USAGE = `usage: apps.ts launch [page or chat id] [--mac] [--phone] [--state "<stub state>"]...
       apps.ts launch stop
  a stub state is a path under /stub and its body: "build working", "fail?path=/api/cmd no", "fail off", "lose phone"`;

function options(args: string[]) {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        mac: { type: 'boolean' },
        phone: { type: 'boolean' },
        state: { type: 'string', multiple: true, default: [] },
      },
    });
    if (positionals.length > 1) throw new Error('one page or chat at a time');
    const both = !values.mac && !values.phone;
    return { page: positionals[0], states: values.state, mac: both || !!values.mac, phone: both || !!values.phone };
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
  const { page, states, mac, phone } = options(args);
  const launched = load();
  if (page === 'stop') {
    const said = await stopAll(launched);
    forget();
    return said;
  }
  // A name the phone does not know is said before anything compiles.
  if (phone && page) phoneLink(page);
  const began = performance.now();
  mkdirSync(DIR, { recursive: true });
  const at = page ? ` on ${page}` : '';

  const ready = (async () => {
    const ports = await openStub(launched);
    const { port } = ports;
    // The chats with a build on the engine are not in an idle stub's list.
    if (page && /^b\d$/.test(page)) await setState(port, 'builds');
    for (const state of states) await setState(port, state);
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
