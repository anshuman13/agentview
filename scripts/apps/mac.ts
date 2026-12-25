// The Mac app: a hidden test copy with its own data folder and bridge, beside the installed one.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { call } from '../desktopBridge';
import { freePort, local, testPort } from './address';
import { isAlive, run, start, stop, until } from './processes';
import { buildOf, DIR, type Launched, REPO, save } from './state';

export async function buildMac(): Promise<string> {
  await run(['./env.sh', 'cargo', 'build'], 1200, path.join(REPO, 'desktop'));
  return path.join(REPO, 'desktop/target/debug/agentview');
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
  writeFileSync(path.join(data, 'gpui-window.json'), JSON.stringify({ x: 40, y: 60, width: 1440, height: 900 }));
}

// Uses the copy that runs, unless it is an older build.
export async function openMac(launched: Launched, binary: string, stub: number): Promise<number> {
  const build = await buildOf(binary);
  const bridge = launched.mac?.bridge ?? (await freePort());
  const log = path.join(DIR, 'mac.log');
  if (!isAlive(launched.mac) || launched.mac.build !== build) {
    await stop(launched.mac);
    const [data, copy] = [path.join(DIR, 'mac'), path.join(DIR, 'agentview')];
    settings(data, local(stub));
    // Its own copy, so that a rebuild does not replace the one that runs. macOS can stop a program whose file was
    // written over, so the old one is removed first. -c shares the data on disk.
    rmSync(copy, { force: true });
    await run(['cp', '-c', binary, copy], 60);
    const env = {
      AGENTVIEW_SERVER: local(stub),
      AGENTVIEW_DATA_DIR: data,
      AGENTVIEW_BRIDGE_PORT: String(testPort(bridge)),
      AGENTVIEW_HIDDEN: '1',
      // Counts as shown, or the hidden window would hold back what it draws.
      AGENTVIEW_AWAKE: '1',
    };
    launched.mac = { ...start([copy], log, env), bridge, build };
    save(launched);
  }
  await until('the Mac app', 30, () => answers(bridge), [launched.mac, log]);
  return bridge;
}
