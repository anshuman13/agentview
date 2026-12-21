import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { webkit } from '@playwright/test';

// Probe once before Playwright starts a fresh worker for every failed browser launch.
export default async function webkitSetup() {
  if (process.platform !== 'darwin' || process.env.PW_TEST_CONNECT_WS_ENDPOINT) return;
  // AppKit aborts even headless when the sandbox denies registration. Probe without initializing AppKit.
  const denied = execFileSync(
    '/usr/bin/python3',
    [
      '-c',
      `
import ctypes as c
lib = c.CDLL('/usr/lib/libSystem.B.dylib')
port = c.c_uint.in_dll(lib, 'bootstrap_port')
for service in ('com.apple.coreservices.launchservicesd', 'com.apple.windowserver.active'):
    if lib.bootstrap_look_up(port, service.encode(), c.byref(c.c_uint())) == 1100:
        print(service)
`,
    ],
    { encoding: 'utf8', timeout: 5000 },
  ).trim();
  if (denied) {
    // Workers read the endpoint from the environment set here.
    process.env.PW_TEST_CONNECT_WS_ENDPOINT = await serverEndpoint(denied);
    return;
  }
  try {
    const browser = await webkit.launch({ headless: true, timeout: 15_000 });
    await browser.close();
  } catch (error) {
    if (!String(error).includes('Abort trap: 6')) throw error;
    throw new Error(
      'macOS aborted WebKit before any tests ran. Run bun run e2e in a Mac session that allows GUI app registration.\n' +
        String(error),
    );
  }
}

// AgentView runs outside the agent's sandbox and starts a Playwright server for this repo.
async function serverEndpoint(denied: string) {
  const dir = encodeURIComponent(resolve(import.meta.dirname, '..'));
  const why = `macOS denied access to ${denied.split('\n').join(', ')}, so WebKit cannot launch here`;
  try {
    const res = await fetch(`http://127.0.0.1:7777/api/webkit?dir=${dir}`, { method: 'POST' });
    const body = (await res.json()) as { endpoint?: string; error?: string };
    if (body.endpoint) return body.endpoint;
    throw new Error(body.error ?? `status ${res.status}`);
  } catch (error) {
    throw new Error(`${why}, and AgentView did not start a WebKit server: ${String(error)}`);
  }
}
