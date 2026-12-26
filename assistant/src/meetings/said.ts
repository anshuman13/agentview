// Where in a transcript the words of a search were said: the sentence, who said it and the lines around it.

export type SaidLine = { who: string; text: string };
// `at` is the line with the words among `lines`.
export type Spot = { who: string; sentence: string; lines: SaidLine[]; at: number };

// "Ada Lovelace: When do the vans come?" A name is up to six words and has a letter first, so 10:42 is none.
const SPOKEN = /^(\p{L}[^\s:]*(?: [^\s:]+){0,5}):\s+(\S.*)$/u;
const TIME = /^\(?\d{1,2}:\d{2}(:\d{2})?\)?$/;

function linesOf(text: string): SaidLine[] {
  return text
    .split('\n')
    .map((l) => l.replace(/^\s*•\s*/, '').trim())
    .filter((l) => l && !TIME.test(l))
    .map((l) => {
      const spoken = SPOKEN.exec(l);
      return spoken ? { who: spoken[1].trim(), text: spoken[2] } : { who: '', text: l };
    });
}

const hits = (text: string, words: string[]) => {
  const low = text.toLowerCase();
  return words.filter((w) => low.includes(w)).length;
};

// The one with the most words, the first of equals.
function best<T>(all: T[], score: (one: T) => number) {
  let [at, top] = [-1, 0];
  all.forEach((one, i) => {
    const n = score(one);
    if (n > top) [at, top] = [i, n];
  });
  return at;
}

// What somebody said goes before a line of the notes above the transcript that has as many of the words.
export function spotOf(words: string[], text: string): Spot | null {
  const all = linesOf(text);
  const i = best(all, (l) => {
    const n = hits(l.text, words);
    return n && n + (l.who ? 0.5 : 0);
  });
  if (i < 0) return null;
  const line = all[i];
  const around = (l: SaidLine | undefined) => (l && !line.who === !l.who ? [l] : []);
  const before = around(all[i - 1]);
  const sentences = line.text.split(/(?<=[.!?])\s+/);
  return {
    who: line.who,
    sentence:
      sentences[
        Math.max(
          best(sentences, (s) => hits(s, words)),
          0,
        )
      ],
    lines: [...before, line, ...around(all[i + 1])],
    at: before.length,
  };
}
