// The one test server both apps talk to (scripts/stub/stub.ts).
import path from 'node:path';
import { freePort, local } from './address';
import { isAlive, start, until } from './processes';
import { DIR, type Launched, type Ports, REPO, save } from './state';

// Whether something listens on that port of this Mac.
export const answers = (port: number) =>
  fetch(`${local(port)}/stub/writes`, { signal: AbortSignal.timeout(2000) }).then(
    () => true,
    () => false,
  );

// One that died starts again on its port, where the apps still look for it.
export async function openStub(launched: Launched): Promise<Ports> {
  const [port, mac, phone] = launched.stub
    ? [launched.stub.port, launched.stub.mac, launched.stub.phone]
    : await Promise.all([freePort(), freePort(), freePort()]);
  const log = path.join(DIR, 'stub.log');
  if (!isAlive(launched.stub)) {
    const env = { STUB_PORT: String(port), STUB_APPS: `mac=${mac},phone=${phone}`, STUB_IDLE: '1', STUB_LOG: '1' };
    launched.stub = { ...start(['bun', path.join(REPO, 'scripts/stub/stub.ts')], log, env), port, mac, phone };
    save(launched);
  }
  await until('the stub', 30, () => answers(port), [launched.stub, log]);
  return { port, mac, phone };
}

// A request an app sent that is not a plain read.
export type Write = { method: string; path: string; body: string; refused?: number; app?: string };

export async function writesOf(port: number): Promise<Write[]> {
  const res = await fetch(`${local(port)}/stub/writes`, { signal: AbortSignal.timeout(10_000) });
  return (await res.json()) as Write[];
}

// The id of an event the stub sends after all it still had to send. An app that has seen it knows the rest too.
export async function markOf(port: number): Promise<string> {
  const res = await fetch(`${local(port)}/stub/mark`, { method: 'POST', signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`the stub put no mark: ${await res.text()}`);
  return res.text();
}

// `build working` posts `working` to /stub/build. `fail off` ends every refusal.
export async function setState(port: number, state: string) {
  const [, name = '', body = ''] = state.trim().match(/^(?:\/?stub\/)?(\S+)\s*(.*)$/s) ?? [];
  const off = name === 'fail' && body === 'off';
  const res = await fetch(`${local(port)}/stub/${name}`, { method: off ? 'DELETE' : 'POST', body: off ? null : body });
  if (!res.ok) throw new Error(`state "${state}": ${await res.text()}`);
}
