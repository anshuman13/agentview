// Reads a shell command into its steps, for a rule that must find a program anywhere in it. It never gives up: what it
// does not know it reads as words. `at` is the place of each character in the command that was asked, also inside quotes.
export type Text = { text: string; at: number[] };
export type Word = Text & { start: number; end: number };
// pipe: steps with the same number are joined by `|`. input: the text of a heredoc or a here-string.
export type Step = { words: Word[]; input: Text[]; pipe: number };

export const textOf = (command: string): Text => ({
  text: command,
  at: Array.from({ length: command.length }, (_, i) => i),
});

export const slice = (t: Text, from: number, to?: number): Text => ({
  text: t.text.slice(from, to),
  at: t.at.slice(from, to),
});

// Words as one text again, as `eval` and `ssh` hand them on.
export function joinWords(words: Word[]): Text {
  const out: Text = { text: '', at: [] };
  for (const w of words) {
    if (out.text) {
      out.text += ' ';
      out.at.push(w.start);
    }
    out.text += w.text;
    for (const p of w.at) out.at.push(p);
  }
  return out;
}

type Heredoc = { step: Step; end: string; tabs: boolean; plain: boolean };

class Reader {
  steps: Step[] = [];
  // The insides of `$(...)`, backticks and `<(...)`, which run as commands of their own.
  inner: Text[] = [];
  private i = 0;
  private pipe = 0;
  private piped = false;
  private step: Step = { words: [], input: [], pipe: 0 };
  private word: Word | null = null;
  // What the next word is instead of an argument: the file of a redirect, or the text of `<<<`.
  private next: 'file' | 'input' | null = null;
  private heredocs: Heredoc[] = [];

  constructor(private src: Text) {}

  read() {
    while (this.i < this.src.text.length) this.char(this.src.text[this.i]);
    this.endStep();
    return this;
  }

  private char(c: string) {
    if (c === ' ' || c === '\t') this.skip();
    else if (c === '\n') this.newline();
    else if (c === '#' && !this.word) this.i = this.find('\n', this.i);
    else if (c === '<' || c === '>') this.redirect(c);
    else if (c === '(' && this.word?.text.endsWith('=')) this.take(this.closing(this.i + 1) + 1);
    else if (';&|()'.includes(c)) this.separator(c);
    else this.wordChar(c);
  }

  private wordChar(c: string) {
    if (c === "'") this.quoted(this.find("'", this.i + 1));
    else if (c === '$' && this.src.text[this.i + 1] === "'") this.ansiQuoted();
    else if (c === '"') this.doubleQuoted();
    else if (c === '\\') this.escaped();
    else if (!this.substitution()) this.take(this.i + 1);
  }

  private skip() {
    this.endWord();
    this.i++;
  }

  private find(what: string, from: number) {
    const at = this.src.text.indexOf(what, from);
    return at < 0 ? this.src.text.length : at;
  }

  // Adds the text up to `to` to the word, `from` later when a quote or a backslash stands before it.
  private take(to: number, from = this.i) {
    const end = Math.min(to, this.src.text.length);
    this.word ??= { text: '', at: [], start: this.src.at[this.i], end: 0 };
    this.word.text += this.src.text.slice(from, end);
    for (let k = from; k < end; k++) this.word.at.push(this.src.at[k]);
    this.i = end;
    if (end) this.word.end = this.src.at[end - 1] + 1;
  }

  private quoted(close: number) {
    this.take(close, this.i + 1);
    this.close();
  }

  // `$'it\'s'`, where a backslash keeps the quote open.
  private ansiQuoted() {
    this.take(this.i, this.i);
    this.i++;
    this.quoted(this.closingQuote(this.i + 1, "'"));
  }

  private close() {
    if (this.i >= this.src.text.length || !this.word) return;
    this.word.end = this.src.at[this.i] + 1;
    this.i++;
  }

  private escaped() {
    const { text } = this.src;
    if (text[this.i + 1] === '\n') this.i += 2;
    else this.take(this.i + 2, this.i + 1);
  }

  private doubleQuoted() {
    const { text } = this.src;
    this.take(this.i + 1, this.i + 1);
    while (this.i < text.length && text[this.i] !== '"') {
      if (text[this.i] === '\\' && /["\\$`\n]/.test(text[this.i + 1] ?? '')) this.escaped();
      else if (!this.substitution()) this.take(this.i + 1);
    }
    this.close();
  }

  private substitution() {
    const { text } = this.src;
    const paren = text.startsWith('$(', this.i);
    if (!paren && text[this.i] !== '`') return false;
    const from = this.i + (paren ? 2 : 1);
    const to = paren ? this.closing(from) : this.find('`', from);
    this.inner.push(slice(this.src, from, to));
    this.take(to + 1);
    return true;
  }

  // The `)` that ends what starts at `from`, past quotes and other brackets.
  private closing(from: number) {
    const { text } = this.src;
    let depth = 1;
    for (let k = from; k < text.length; k++) {
      const c = text[k];
      if (c === '\\') k++;
      else if (c === "'") k = this.find("'", k + 1);
      else if (c === '"') k = this.closingQuote(k + 1);
      else if (c === '(') depth++;
      else if (c === ')' && --depth === 0) return k;
    }
    return text.length;
  }

  private closingQuote(from: number, quote = '"') {
    const { text } = this.src;
    let k = from;
    while (k < text.length && text[k] !== quote) k += text[k] === '\\' ? 2 : 1;
    return k;
  }

  private redirect(c: string) {
    const { text } = this.src;
    if (text[this.i + 1] === '(') {
      const to = this.closing(this.i + 2);
      this.inner.push(slice(this.src, this.i + 2, to));
      this.take(to + 1);
      return;
    }
    if (this.word && /^\d+$/.test(this.word.text)) this.word = null;
    this.endWord();
    if (text.startsWith('<<<', this.i)) {
      this.i += 3;
      this.next = 'input';
    } else if (text.startsWith('<<', this.i)) this.heredoc();
    else {
      while (this.i < text.length && (text[this.i] === c || '&|'.includes(text[this.i]))) this.i++;
      this.next = 'file';
    }
  }

  private heredoc() {
    const m = /^<<(-?)[ \t]*(\\|'|")?([\w.-]+)['"]?/.exec(this.src.text.slice(this.i, this.i + 200));
    if (m) this.heredocs.push({ step: this.step, end: m[3], tabs: Boolean(m[1]), plain: Boolean(m[2]) });
    this.i += m?.[0].length ?? 2;
  }

  private newline() {
    this.endStep();
    // A line that ends in `|` goes on in the next one.
    if (!this.piped) this.pipe++;
    this.step.pipe = this.pipe;
    this.i++;
    for (const h of this.heredocs.splice(0)) this.body(h);
  }

  private body(h: Heredoc) {
    const { text } = this.src;
    const from = this.i;
    while (this.i < text.length) {
      const start = this.i;
      const end = this.find('\n', start);
      this.i = Math.min(end + 1, text.length);
      const line = text.slice(start, end);
      if ((h.tabs ? line.replace(/^\t+/, '') : line) !== h.end) continue;
      this.keepBody(h, slice(this.src, from, start));
      return;
    }
    this.keepBody(h, slice(this.src, from));
  }

  private keepBody(h: Heredoc, body: Text) {
    h.step.input.push(body);
    if (!h.plain) this.inner.push(...substitutions(body));
  }

  private separator(c: string) {
    const { text } = this.src;
    this.endStep();
    const twice = text[this.i + 1] === c;
    const piped = c === '|' && !twice;
    this.i += twice || (c === '|' && text[this.i + 1] === '&') ? 2 : 1;
    if (c === '&' && text[this.i] === '>') return;
    if (!piped) this.pipe++;
    this.piped = piped;
    this.step.pipe = this.pipe;
  }

  private endWord() {
    const { word } = this;
    this.word = null;
    if (!word) return;
    if (this.next === 'input') this.step.input.push(word);
    else if (this.next !== 'file') this.step.words.push(word);
    this.next = null;
  }

  private endStep() {
    this.endWord();
    this.next = null;
    if (this.step.words.length) {
      this.steps.push(this.step);
      this.piped = false;
    }
    this.step = { words: [], input: [], pipe: this.pipe };
  }
}

// The commands inside a text the shell only fills in, such as an unquoted heredoc.
function substitutions(body: Text): Text[] {
  if (!/\$\(|`/.test(body.text)) return [];
  const quoted: Text = { text: `"${body.text.replace(/"/g, ' ')}"`, at: [body.at[0], ...body.at, body.at.at(-1) ?? 0] };
  return new Reader(quoted).read().inner;
}

export function readShell(src: Text): { steps: Step[]; inner: Text[] } {
  const { steps, inner } = new Reader(src).read();
  return { steps, inner };
}
