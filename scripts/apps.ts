// The review tools for agents: the Mac app and the phone app on one stub. The code is in scripts/apps/.
//   bun scripts/apps.ts launch [page or chat id] [--mac] [--phone] [--state "<stub state>"]...
//   bun scripts/apps.ts launch stop
//   bun scripts/apps.ts drive ["<steps for both>"] [--mac "<steps>"] [--phone "<steps>"]
//   bun scripts/apps.ts inspect
import { USAGE as DRIVE, driveWord } from './apps/drive';
import { USAGE as INSPECT, inspectWord } from './apps/inspect';
import { USAGE as LAUNCH, launchWord } from './apps/launch';
import { Usage } from './apps/usage';

const WORDS: Record<string, { usage: string; run: (args: string[]) => Promise<string> }> = {
  launch: { usage: LAUNCH, run: launchWord },
  drive: { usage: DRIVE, run: driveWord },
  inspect: { usage: INSPECT, run: inspectWord },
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
