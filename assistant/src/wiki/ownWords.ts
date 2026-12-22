import { norm } from '../../../shared/wiki/claimMatch.js';

const MIN_WORDS = 3;
// The apps paste as plain text, so nothing marks a paste. A message this long is taken to hold one.
const PASTE_CHARS = 1500;
// Fenced code, tagged blocks and quoted lines; one that never closes, as in a message cut short, runs to the end.
const BLOCKS =
  /(`{3,}|~{3,})[\s\S]*?(?:\1|(?![\s\S]))|<([a-z][\w-]*)\b[^>]*>[\s\S]*?(?:<\/\2\s*>|(?![\s\S]))|^[ \t]*>.*$/gim;

const plain = (t: string) => norm(t.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"'));
const letter = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

function holds(text: string, quote: string) {
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1))
    if (!letter(text[i - 1]) && !letter(text[i + quote.length])) return true;
  return false;
}

// Whether you wrote these words yourself in one of the messages, case and spaces aside.
export function ownWords(quote: string, messages: string[]) {
  const words = plain(quote).replace(/^["'\s]+|["'\s.,;:!?]+$/g, '');
  if (words.split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w)).length < MIN_WORDS) return false;
  return messages
    .map((m) => plain(m.replace(BLOCKS, '\n\0\n')))
    .some((m) => m.length <= PASTE_CHARS && holds(m, words));
}
