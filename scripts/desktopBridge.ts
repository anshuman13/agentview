// What the scripts that talk to the desktop app share: the bridge's words and one call to it.

// Splits a step as a shell would: spaces part words, quotes keep them together.
export function words(text: string): string[] {
  return [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
}

const isNumber = (s: string | undefined) => s !== undefined && s !== '' && Number.isFinite(Number(s));

const isSideButton = (args: string[]) => args.length === 1 && (args[0] === 'back' || args[0] === 'forward');

// `120 340 right` as it is; a label in quotes, so that the flags after it are not part of it.
function target(args: string[]): string {
  if (isNumber(args[0]) && isNumber(args[1])) return args.join(' ');
  const isFlag = (s: string) => s === 'right' || s === 'double';
  // The first word is always the label's.
  const end = Math.max(1, args.findLastIndex((a) => !isFlag(a)) + 1);
  return `"${args.slice(0, end).join(' ')}" ${args.slice(end).join(' ')}`.trim();
}

const joined = (args: string[]) => args.join(' ');
const lines = (args: string[]) => args.join('\n');
const none = () => '';

const BODIES: Record<string, (args: string[]) => string> = {
  state: none,
  read: none,
  inspect: none,
  frames: none,
  settle: none,
  open: joined,
  theme: joined,
  keys: lines,
  click: (args) => (isSideButton(args) ? joined(args) : target(args)),
  hover: target,
  scroll: joined,
  swipe: joined,
  drag: joined,
  window: joined,
  shot: (args) => args[0] ?? '',
  clipboard: joined,
  pick: lines,
};

export function bodyOf(cmd: string, args: string[]): string {
  const body = BODIES[cmd];
  if (!body) throw new Error(`unknown word ${cmd}, use ${Object.keys(BODIES).join(', ')}`);
  return body(args);
}

// The bridge's answer; an error answer or no answer throws.
export async function call(port: number, cmd: string, body: string): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${port}/${cmd}`, {
    method: 'POST',
    body,
    signal: AbortSignal.timeout(30_000),
  }).catch((e: Error) => {
    throw new Error(`desktop app not reachable on 127.0.0.1:${port} (${e.message})`);
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${cmd}: ${text}`);
  return text;
}
