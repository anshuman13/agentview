// Inspect: asks the apps that launch opened for the layout mistakes on their screens. Each app finds its own
// (words/inspect.rs on the Mac, bridge/Inspect.kt on the phone), by the rules in shared/fixtures/layout-problems.json.
import { answered, driven, rest } from './drive';
import { load } from './state';
import type { App } from './steps';
import { Usage } from './usage';

export const USAGE = `usage: apps.ts inspect
  lists text that is cut or overlaps, and what is partly outside the screen, in each app that runs
  places are x y width height, as drive's read gives them`;

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

// `said` is the app's answer, a line for each finding. Text shortened with an ellipsis can be meant, so it comes apart.
export function listed(app: App, said: string, unrest = ''): string {
  const all = said.split('\n').filter(Boolean);
  const shortened = all.filter((line) => line.startsWith('shortened '));
  const problems = all.filter((line) => !line.startsWith('shortened '));
  const lines = [`${app}: ${problems.length ? count(problems.length, 'problem') : 'no problems'}`];
  lines.push(...problems.map((line) => `  ${line}`));
  if (shortened.length) lines.push(`${app}: ${count(shortened.length, 'shortened text')}, fine where meant`);
  lines.push(...shortened.map((line) => `  ${line.slice('shortened '.length)}`));
  if (unrest) lines.push(`${app}: not at rest: ${unrest}`);
  return lines.join('\n');
}

export async function inspectWord(args: string[]): Promise<string> {
  if (args.length) throw new Usage('inspect takes no more words');
  const launched = load();
  const apps = (['mac', 'phone'] as const).filter((app) => launched[app]);
  if (!apps.length) throw new Error('no app runs, start them with: bun scripts/apps.ts launch');
  const lists = apps.map(async (app) => {
    try {
      const on = driven(launched, app);
      // A screen that still moves would show mistakes that are gone a moment later.
      const unrest = await rest(on, false).catch((e) => (e as Error).message);
      return listed(app, await answered(on, 'inspect'), unrest);
    } catch (e) {
      process.exitCode = 1;
      return `${app}: ${(e as Error).message}`;
    }
  });
  return (await Promise.all(lists)).join('\n');
}
