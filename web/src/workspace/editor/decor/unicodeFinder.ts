export type UnicodeFlag = {
  from: number;
  to: number;
  kind: 'invisible' | 'confusable';
  name: string;
  code: string;
  replace?: string;
};

const INVISIBLE: Record<string, [string, string]> = {
  '\u00a0': ['No-Break Space', ' '],
  '\u200b': ['Zero Width Space', ''],
  '\u200c': ['Zero Width Non-Joiner', ''],
  '\u200d': ['Zero Width Joiner', ''],
  '\u200e': ['Left-to-Right Mark', ''],
  '\u200f': ['Right-to-Left Mark', ''],
  '\u2028': ['Line Separator', ''],
  '\u2029': ['Paragraph Separator', ''],
  '\ufeff': ['Zero Width No-Break Space', ''],
};

const QUOTES: Record<string, [string, string]> = {
  '\u2018': ['Left Single Quotation Mark', "'"],
  '\u2019': ['Right Single Quotation Mark', "'"],
  '\u201c': ['Left Double Quotation Mark', '"'],
  '\u201d': ['Right Double Quotation Mark', '"'],
};

const CONFUSABLE: Record<string, [string, string]> = {
  а: ['Cyrillic Small Letter A', 'a'],
  е: ['Cyrillic Small Letter Ie', 'e'],
  о: ['Cyrillic Small Letter O', 'o'],
  р: ['Cyrillic Small Letter Er', 'p'],
  с: ['Cyrillic Small Letter Es', 'c'],
  у: ['Cyrillic Small Letter U', 'y'],
  х: ['Cyrillic Small Letter Ha', 'x'],
  і: ['Cyrillic Small Letter Byelorussian-Ukrainian I', 'i'],
  ј: ['Cyrillic Small Letter Je', 'j'],
  ѕ: ['Cyrillic Small Letter Dze', 's'],
  А: ['Cyrillic Capital Letter A', 'A'],
  В: ['Cyrillic Capital Letter Ve', 'B'],
  Е: ['Cyrillic Capital Letter Ie', 'E'],
  К: ['Cyrillic Capital Letter Ka', 'K'],
  М: ['Cyrillic Capital Letter Em', 'M'],
  Н: ['Cyrillic Capital Letter En', 'H'],
  О: ['Cyrillic Capital Letter O', 'O'],
  Р: ['Cyrillic Capital Letter Er', 'P'],
  С: ['Cyrillic Capital Letter Es', 'C'],
  Т: ['Cyrillic Capital Letter Te', 'T'],
  Х: ['Cyrillic Capital Letter Ha', 'X'],
  ο: ['Greek Small Letter Omicron', 'o'],
  ν: ['Greek Small Letter Nu', 'v'],
  Α: ['Greek Capital Letter Alpha', 'A'],
  Β: ['Greek Capital Letter Beta', 'B'],
  Ε: ['Greek Capital Letter Epsilon', 'E'],
  Η: ['Greek Capital Letter Eta', 'H'],
  Ι: ['Greek Capital Letter Iota', 'I'],
  Κ: ['Greek Capital Letter Kappa', 'K'],
  Μ: ['Greek Capital Letter Mu', 'M'],
  Ν: ['Greek Capital Letter Nu', 'N'],
  Ο: ['Greek Capital Letter Omicron', 'O'],
  Ρ: ['Greek Capital Letter Rho', 'P'],
  Τ: ['Greek Capital Letter Tau', 'T'],
  Χ: ['Greek Capital Letter Chi', 'X'],
  '\u2212': ['Minus Sign', '-'],
};

const CANDIDATE = new RegExp(
  `[${Object.keys({ ...INVISIBLE, ...QUOTES, ...CONFUSABLE }).join('')}\\uff01-\\uff5e]`,
  'g',
);
const LETTER = /[\p{L}\p{M}]/u;

const hex = (ch: string) => `U+${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;

// True when the word around `i` has a non-ASCII letter that is not itself confusable, so it is real non-Latin text.
function inForeignWord(text: string, i: number): boolean {
  let a = i;
  let b = i + 1;
  while (a > 0 && LETTER.test(text[a - 1])) a--;
  while (b < text.length && LETTER.test(text[b])) b++;
  for (let k = a; k < b; k++) if (text.charCodeAt(k) > 127 && !CONFUSABLE[text[k]]) return true;
  return false;
}

// The name and ASCII stand-in of a look-alike at text[i], or null where it is allowed.
function lookAlike(text: string, i: number, context: 'comment' | 'string' | null): [string, string] | null {
  const ch = text[i];
  const quote = QUOTES[ch];
  if (context === 'comment' || (quote && context === 'string')) return null;
  if (quote) return quote;
  if (CONFUSABLE[ch]) return inForeignWord(text, i) ? null : CONFUSABLE[ch];
  const ascii = String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
  return [`Fullwidth ${ascii}`, ascii];
}

// VS Code's editor.unicodeHighlight: invisible characters everywhere, characters confused with ASCII only when
// `confusables` (off in Markdown and plain text), outside comments and, for curly quotes, outside strings.
// `where` tells if a document position is in a comment or string; `offset` is the position of text[0].
export function unicodeFlags(
  text: string,
  offset: number,
  confusables: boolean,
  where: (pos: number) => 'comment' | 'string' | null = () => null,
): UnicodeFlag[] {
  const out: UnicodeFlag[] = [];
  for (const m of text.matchAll(CANDIDATE)) {
    const ch = m[0];
    const pos = offset + m.index;
    const flag = { from: pos, to: pos + 1, code: hex(ch) };
    const invisible = INVISIBLE[ch];
    if (invisible) {
      if (ch !== '\ufeff' || pos > 0)
        out.push({ ...flag, kind: 'invisible', name: invisible[0], replace: invisible[1] });
      continue;
    }
    const found = confusables && lookAlike(text, m.index, where(pos));
    if (found) out.push({ ...flag, kind: 'confusable', name: found[0], replace: found[1] });
  }
  return out;
}
