const MAX_SECONDS = 5;
const UNIT = { s: 1, m: 60, h: 3600, d: 86400 } as const;

export const SLEEP_REFUSAL = `Not run: a foreground sleep over ${MAX_SECONDS} seconds wastes the user's time. Wait on the real condition with a time limit, such as \`until curl -sf <url>; do sleep 2; done\`, or run the command with run_in_background: true and wait for its notification.`;

const depth = (before: string) => (before.match(/\bdo\b/g)?.length ?? 0) - (before.match(/\bdone\b/g)?.length ?? 0);

// Whether a foreground command sleeps longer than MAX_SECONDS outside a polling loop.
export function longSleep(command: string, background = false) {
  if (background) return false;
  for (const m of command.matchAll(
    /(?:^|[;&|(\n]|\bdo|\bthen|\belse)\s*sleep\s+(\d+(?:\.\d+)?)([smhd]?)(?=$|[\s;&|)])/g,
  )) {
    const seconds = Number(m[1]) * UNIT[(m[2] || 's') as keyof typeof UNIT];
    if (seconds > MAX_SECONDS && depth(command.slice(0, m.index + m[0].lastIndexOf('sleep'))) <= 0) return true;
  }
  return false;
}
