import { exec } from '../../../shared/node/exec.js';

// The first line of `pmset -g batt`: Now drawing from 'Battery Power'
export const drawsBattery = (text: string) => /drawing from 'Battery Power'/.test(text);

// Whether this Mac runs on its battery now. False when that is not known.
export async function onBattery() {
  if (process.platform !== 'darwin') return false;
  const got = await exec('/usr/bin/pmset', ['-g', 'batt'], { timeout: 2000 }).catch(() => null);
  return drawsBattery(got?.stdout ?? '');
}
