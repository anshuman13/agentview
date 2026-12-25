// What a step changed on a screen, from the text the bridges' `read` gave before and after it.

// A line of `read`: a text, an icon or a description, or a remark of the bridge. `at` is its window, left and top.
type Shown = { said: string; at: [number, number, number] | null };

// How far a changed text may have moved, in points or pixels, and still be the same one.
const NEAR = 4;

function shown(screen: string): Shown[] {
  let window = 0;
  return screen.split('\n').flatMap((line): Shown[] => {
    if (!line || /^window \d+$/.test(line)) {
      window = Number(line.split(' ')[1] ?? window);
      return [];
    }
    const [, left, top, kind, name] =
      /^(-?\d+) (-?\d+) \d+ \d+ (?:tap )?(text|icon|description) (.*)$/.exec(line) ?? [];
    if (!kind) return [{ said: line, at: null }];
    return [{ said: kind === 'text' ? name : `${kind} ${name}`, at: [window, Number(left), Number(top)] }];
  });
}

// A running time: "6m 9s", "2.4s", "0:09".
export const CLOCK = /(?:\d+(?:\.\d+)?\s?(?:ms|h|m|s|min|sec)(?![a-z])\s?)+|\d+:\d\d/gi;

// What a screen says, the same while only a clock on it runs. Without places, since a clock moves the text beside it.
export const timeless = (screen: string) =>
  shown(screen)
    .map(({ said }) => said.replace(CLOCK, '0'))
    .join('\n');

// `all` without one of each in `others`.
function without(all: Shown[], others: Shown[]): Shown[] {
  const count = new Map<string, number>();
  for (const { said } of others) count.set(said, (count.get(said) ?? 0) + 1);
  return all.filter(({ said }) => {
    const left = count.get(said) ?? 0;
    count.set(said, left - 1);
    return left <= 0;
  });
}

const isNear = (a: Shown, b: Shown) =>
  !!a.at && !!b.at && a.at[0] === b.at[0] && Math.abs(a.at[1] - b.at[1]) <= NEAR && Math.abs(a.at[2] - b.at[2]) <= NEAR;

// `~` for a text that changed in its place, `-` for one that went away, `+` for one that appeared. A text that only
// moved is not a change.
export function changes(before: string, after: string): string[] {
  const [old, now] = [shown(before), shown(after)];
  const gone = without(old, now);
  const come = without(now, old);
  const changed: string[] = [];
  const left = gone.filter((g) => {
    const i = come.findIndex((c) => isNear(g, c));
    if (i >= 0) changed.push(`~ ${g.said} -> ${come.splice(i, 1)[0].said}`);
    return i < 0;
  });
  return [...changed, ...left.map((g) => `- ${g.said}`), ...come.map((c) => `+ ${c.said}`)];
}
