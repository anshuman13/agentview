// The one test server both apps talk to (scripts/stub/stub.ts).
import path from 'node:path';
import { freePort, local } from './address';
import { isAlive, start, until } from './processes';
import { DIR, type Launched, REPO, save } from './state';

const answers = (url: string) =>
  fetch(url, { signal: AbortSignal.timeout(2000) }).then(
    () => true,
    () => false,
  );

// One that died starts again on its port, where the apps still look for it.
export async function openStub(launched: Launched): Promise<number> {
  const port = launched.stub?.port ?? (await freePort());
  const url = local(port);
  const log = path.join(DIR, 'stub.log');
  if (!isAlive(launched.stub)) {
    const env = { STUB_PORT: String(port), STUB_IDLE: '1', STUB_LOG: '1' };
    launched.stub = { ...start(['bun', path.join(REPO, 'scripts/stub/stub.ts')], log, env), port };
    save(launched);
  }
  await until('the stub', 30, () => answers(`${url}/stub/writes`), [launched.stub, log]);
  return port;
}

// `build working` posts `working` to /stub/build. `fail off` ends every refusal.
export async function setState(port: number, state: string) {
  const [, name = '', body = ''] = state.trim().match(/^(?:\/?stub\/)?(\S+)\s*(.*)$/s) ?? [];
  const off = name === 'fail' && body === 'off';
  const res = await fetch(`${local(port)}/stub/${name}`, { method: off ? 'DELETE' : 'POST', body: off ? null : body });
  if (!res.ok) throw new Error(`state "${state}": ${await res.text()}`);
}
