import { parseWhen, stripWhen } from './engine';
import { parseRepeat } from './recur';
import { estimateMin, minutesText, withEstimate } from './plan';

const takeTags = (typed: string) => ({
  title: typed
    .replace(/(^|\s)#[\p{L}\d_-]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim(),
  tags: [...typed.matchAll(/(?:^|\s)#([\p{L}\d_-]+)/gu)].map((m) => m[1].toLowerCase()),
});

export function parseCapture(typed: string, now: Date, pickedAt?: number | null) {
  const { title: plain, tags } = takeTags(typed);
  const picked = pickedAt !== undefined;
  const rep = picked ? null : parseRepeat(plain, now);
  const w = picked || rep ? null : parseWhen(plain, now);
  const at = picked ? pickedAt : (rep?.at ?? w?.at ?? null);
  const title = withEstimate((rep ? rep.title : stripWhen(plain, w) || plain) || typed);
  return { title, at, tags, repeat: rep?.text ?? null };
}

export function captureChips({ title, tags, repeat }: ReturnType<typeof parseCapture>): [string, string][] {
  const est = estimateMin(title);
  return [
    ...(repeat ? [['sync', repeat.replace(/^Repeats: /, '')] as [string, string]] : []),
    ...tags.map((t): [string, string] => ['tag', t]),
    ...(est ? [['watch', minutesText(est)] as [string, string]] : []),
  ];
}
