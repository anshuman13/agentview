// What the measuring scripts share about a running desktop test copy (scripts/desktop-test.sh).
import { readFileSync } from 'node:fs';

// The app's process id: the last one the copy started.
export const copyPid = (dir: string) => readFileSync(`${dir}/pids`, 'utf8').trim().split('\n').at(-1) ?? '';

// CPU seconds used so far, from ps's [[dd-]hh:]mm:ss.cc: top's own percent has one decimal.
export function cpuSeconds(pid: string) {
  const time = Bun.spawnSync(['ps', '-o', 'time=', '-p', pid]).stdout.toString().trim();
  if (!time) throw new Error(`no process ${pid}`);
  return time.split(/[-:]/).reduce((sum, part) => sum * 60 + Number(part), 0);
}
