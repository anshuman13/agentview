// What never goes into the wiki or memory, checked on every way in: the proposal gate, wiki_propose, and Remember,
// Propose and Edit on both apps. Mirrored in WikiNeverStore.kt and never_store.rs, all checked by
// shared/fixtures/never-store.json. The patterns have no lookaround, because Rust's regex has none.
// The fixture spells one letter of each key as a \u escape, so secret scanners do not stop a push.

const PASS = '(?:password|passwd|passphrase|passord|pwd)';
const KEY = '(?:secret|token|(?:api|access|private)[ _-]?key)';
const Q = '["\'`]?';

const SHAPES: [string, RegExp][] = [
  ['a private key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY/],
  ['a sign-in token', /(?:^|[^A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/],
  [
    'an access key',
    /(?:^|[^A-Za-z0-9])(?:sk-[A-Za-z0-9_-]{20,}|[rs]k_(?:live|test)_[A-Za-z0-9]{10,}|gh[oprsu]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|xox[a-z]-[A-Za-z0-9-]{10,}|xapp-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{30,}|ya29\.[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{30,}|hf_[A-Za-z0-9]{30,}|lin_api_[A-Za-z0-9]{20,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|hooks\.slack\.com\/services\/[A-Z0-9]+\/[A-Z0-9]+\/[A-Za-z0-9]+)/,
  ],
  ['a login in a link', /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s/@:]*:[^\s/@]+@/],
  ['a password', new RegExp(`${PASS}${Q}\\s*=\\s*${Q}[^\\s"'\`=<>$*%{(\\[][^\\s"'\`]{3,}`, 'i')],
  ['a password', new RegExp(`${KEY}${Q}\\s*=\\s*${Q}[^\\s"'\`=<>$*%{(\\[][^\\s"'\`]{7,}`, 'i')],
];

// A value after the word itself: only one with letters and digits counts, so a rule about passwords passes.
const SAID = [
  new RegExp(`${PASS}${Q}(?:\\s*:\\s*|\\s+(?:is|er)\\s+)${Q}([^\\s"'\`]{6,})`, 'gi'),
  new RegExp(`${KEY}${Q}(?:\\s*:\\s*|\\s+(?:is|er)\\s+|\\s+)${Q}([A-Za-z0-9_+=-]{16,})`, 'gi'),
];
const CARD =
  /(?:[3-6][0-9]{3}|2[2-7][0-9]{2})(?:(?:[ -][0-9]{4}){3}|[0-9]{9,15})|3[47][0-9]{2}[ -][0-9]{6}[ -][0-9]{5}/g;
const NATIONAL = /[0-9]{6}[ -]?[0-9]{5}/g;
const EMAIL = /[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;

const mixed = (v: string) => /[A-Za-z]/.test(v) && /[0-9]/.test(v) && !v.includes('://');

// The digits of each match that is not part of a longer word or number.
const numbers = (text: string, re: RegExp) =>
  [...text.matchAll(re)]
    .filter((m) => !/[A-Za-z0-9_+]/.test(`${text[m.index - 1] ?? ''}${text[m.index + m[0].length] ?? ''}`))
    .map((m) => [...m[0].replace(/[ -]/g, '')].map(Number));

const luhn = (d: number[]) =>
  d.reduceRight((sum, n, i) => sum + ((d.length - i) % 2 ? n : n > 4 ? n * 2 - 9 : n * 2), 0) % 10 === 0;

// Both check digits of a Norwegian national id.
const nationalId = (d: number[]) =>
  [
    [3, 7, 6, 1, 8, 9, 4, 5, 2, 1],
    [5, 4, 3, 2, 7, 6, 5, 4, 3, 2, 1],
  ].every((w) => w.reduce((sum, n, i) => sum + n * d[i], 0) % 11 === 0);

// The kind of thing in the text that is never stored, or null. The answer never repeats the text.
export function neverStore(text: string): string | null {
  const shape = SHAPES.find(([, re]) => re.test(text));
  if (shape) return shape[0];
  if (SAID.some((re) => [...text.matchAll(re)].some((m) => mixed(m[1])))) return 'a password';
  if (numbers(text, CARD).some(luhn)) return 'a card number';
  if (numbers(text, NATIONAL).some(nationalId)) return 'a national id number';
  if ([...text.matchAll(EMAIL)].some((m) => !m[0].startsWith('git@'))) return 'an email address';
  return null;
}
