// The review tools for agents: the Mac app and the phone app on one stub. The code is in scripts/apps/.
//   bun scripts/apps.ts launch [page or chat id] [--mac] [--phone] [--show] [--state "<stub state>"]...
//   bun scripts/apps.ts launch stop
//   bun scripts/apps.ts drive ["<steps for both>"] [--mac "<steps>"] [--phone "<steps>"] [--save <name>]
//   bun scripts/apps.ts retest <name>
//   bun scripts/apps.ts inspect
//   bun scripts/apps.ts compare [<drawing.html>] [--mac <drawing.html>] [--phone <drawing.html>] [--state <drawing's state>]
import { USAGE as COMPARE, compareWord } from './apps/compare';
import { USAGE as DRIVE, driveWord } from './apps/drive';
import { USAGE as INSPECT, inspectWord } from './apps/inspect';
import { USAGE as LAUNCH, launchWord } from './apps/launch';
import { USAGE as RETEST, retestWord } from './apps/retest';
import { Usage } from './apps/usage';

const WORDS: Record<string, { usage: string; run: (args: string[]) => Promise<string> }> = {
  launch: { usage: LAUNCH, run: launchWord },
  drive: { usage: DRIVE, run: driveWord },
  retest: { usage: RETEST, run: retestWord },
  inspect: { usage: INSPECT, run: inspectWord },
  compare: { usage: COMPARE, run: compareWord },
};

const [name = '', ...args] = process.argv.slice(2);
const word = Object.hasOwn(WORDS, name) ? WORDS[name] : undefined;
try {
  if (!word) throw new Usage(name && `no word ${name}`);
  console.log(await word.run(args));
} catch (e) {
  const { message } = e as Error;
  if (message) console.error(message);
  if (e instanceof Usage) console.error((word ? [word] : Object.values(WORDS)).map((w) => w.usage).join('\n'));
  process.exitCode = e instanceof Usage ? 2 : 1;
}
