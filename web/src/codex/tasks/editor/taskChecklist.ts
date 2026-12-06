import { withRule } from '../../data/tasks/recur';

const CHECK_RE = /^\s*[-*] \[([ xX])\](.*)$/gm;

const LINE_RE = new RegExp(CHECK_RE.source, 'm');

export const checkItems = (text: string | null) =>
  [...(text ?? '').matchAll(CHECK_RE)].map((m) => ({ done: /x/i.test(m[1]), label: m[2].trim() }));

// An ask's text split into its quote (the lines before the first checklist line) and its steps.
export const askParts = (text: string | null) => {
  const t = (text ?? '').trim();
  const lines = t.split('\n');
  const first = lines.findIndex((l) => LINE_RE.test(l));
  return { quote: first < 0 ? t : lines.slice(0, first).join('\n').trim(), steps: checkItems(t) };
};

// Flips the box of the nth checklist line.
export const toggleCheck = (text: string, n: number) => {
  let i = 0;
  return text.replace(CHECK_RE, (line, box: string) =>
    i++ === n ? line.replace(`[${box}]`, /x/i.test(box) ? '[ ]' : '[x]') : line,
  );
};

// Appends a new unticked line after the last checklist line, or at the end of the notes when there is none.
export const addCheck = (text: string, label: string) => {
  const line = label.trim();
  if (!line) return text;
  const lines = text.split('\n');
  const last = lines.map((l) => LINE_RE.test(l)).lastIndexOf(true);
  if (last < 0) return `${text}${text && !text.endsWith('\n') ? '\n' : ''}- [ ] ${line}`;
  lines.splice(last + 1, 0, `- [ ] ${line}`);
  return lines.join('\n');
};

// Moves checklist line `from` so it ends up as checklist line `to`; every other line stays where it is.
export const moveCheck = (text: string, from: number, to: number) => {
  const lines = text.split('\n');
  const slots = lines.flatMap((l, i) => (LINE_RE.test(l) ? [i] : []));
  if (from === to || Math.min(from, to) < 0 || Math.max(from, to) >= slots.length) return text;
  const moved = slots.map((i) => lines[i]);
  moved.splice(to, 0, ...moved.splice(from, 1));
  slots.forEach((i, k) => {
    lines[i] = moved[k];
  });
  return lines.join('\n');
};

// The notes as the read view shows them: the checklist and the repeat rule live in their own controls.
export const noteView = (text: string) =>
  withRule(text, null)
    .split('\n')
    .filter((l) => !LINE_RE.test(l))
    .join('\n')
    .trim();
