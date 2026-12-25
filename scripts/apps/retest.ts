// Retest: runs steps that Drive saved again, from the same start, and says which of them answer differently now.
import { parseArgs } from 'node:util';
import { answerOf, differences } from './answer';
import { runAfresh } from './drive';
import { readSaved } from './saved';
import { load } from './state';
import { parseSteps } from './steps';
import { Usage } from './usage';

export const USAGE = `usage: apps.ts retest <name>
  the name given to drive --save; opens the apps again with empty data and runs those steps`;

function nameIn(args: string[]): string {
  try {
    const { positionals } = parseArgs({ args, allowPositionals: true });
    if (positionals.length !== 1) throw new Error('needs one name');
    return positionals[0];
  } catch (e) {
    throw new Usage((e as Error).message);
  }
}

export async function retestWord(args: string[]): Promise<string> {
  const name = nameIn(args);
  const { start, apps } = readSaved(name);
  const plan = apps.map(({ app, steps }) => ({ app, steps: parseSteps(app, steps.join('; ')) }));
  const ran = await runAfresh(load(), start, plan);
  const changed = apps.flatMap(({ app, steps, answers }, i) =>
    differences(app, steps, answers, ran[i].results.map(answerOf)),
  );
  // A script sees by the exit code that something answers differently.
  if (changed.length || ran.some(({ results }) => results.at(-1)?.problem)) process.exitCode = 1;
  const stops = ran.flatMap(({ app, results }) => {
    const problem = results.at(-1)?.problem;
    return problem ? [`${app} stops at step ${results.length - 1}: ${problem.split('\n')[0]}`] : [];
  });
  return [...(changed.length ? changed : [`${name}: nothing changed`]), ...stops].join('\n');
}
