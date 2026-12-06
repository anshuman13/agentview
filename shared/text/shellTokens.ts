export type ShellKind =
  | 'command'
  | 'flag'
  | 'string'
  | 'variable'
  | 'number'
  | 'operator'
  | 'comment'
  | 'path'
  | 'text';
export type ShellSpan = { kind: ShellKind; text: string };

const OPERATORS = ['&&', '||', '>>', '>&', '&>', '$(', '|', '&', ';', '>', '<', '(', ')'];
const STARTS_COMMAND = new Set(['&&', '||', '$(', '|', '&', ';', '(']);
const BREAK = ' \t\n|&;<>()\'"$';
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;
const NUMBER = /^\d+(\.\d+)?$/;

export function shellTokens(src: string): ShellSpan[] {
  const out: ShellSpan[] = [];
  const push = (kind: ShellKind, text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  let i = 0;
  let expectCommand = true;
  let wordStart = true;
  let inAssign = false;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n') {
      push('text', c);
      if (c === '\n') expectCommand = true;
      wordStart = true;
      inAssign = false;
      i++;
      continue;
    }
    if (c === '#' && wordStart) {
      const end = src.indexOf('\n', i);
      const stop = end < 0 ? src.length : end;
      push('comment', src.slice(i, stop));
      i = stop;
      continue;
    }
    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (op) {
      push('operator', op);
      if (STARTS_COMMAND.has(op)) expectCommand = true;
      wordStart = true;
      inAssign = false;
      i += op.length;
      continue;
    }
    wordStart = false;
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += c === '"' && src[j] === '\\' ? 2 : 1;
      const stop = Math.min(j + 1, src.length);
      push('string', src.slice(i, stop));
      i = stop;
      if (!inAssign) expectCommand = false;
      continue;
    }
    if (c === '$') {
      let j = i + 1;
      if (src[j] === '{') {
        const end = src.indexOf('}', j);
        j = end < 0 ? src.length : end + 1;
      } else if (j < src.length && /[A-Za-z_]/.test(src[j])) {
        while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      } else if (j < src.length && /[0-9?!#@*$-]/.test(src[j])) j++;
      push(j > i + 1 ? 'variable' : 'text', src.slice(i, j));
      i = j;
      if (!inAssign) expectCommand = false;
      continue;
    }
    let j = i;
    while (j < src.length && !BREAK.includes(src[j])) j += src[j] === '\\' ? 2 : 1;
    j = Math.min(j, src.length);
    const word = src.slice(i, j);
    const assign = expectCommand ? ASSIGN.exec(word) : null;
    if (assign) {
      push('variable', assign[0].slice(0, -1));
      push('operator', '=');
      push('text', word.slice(assign[0].length));
      inAssign = true;
    } else if (inAssign) push('text', word);
    else if (expectCommand) {
      push('command', word);
      expectCommand = false;
    } else push(wordKind(word), word);
    i = j;
  }
  return out;
}

function wordKind(word: string): ShellKind {
  if (word.length > 1 && word[0] === '-') return 'flag';
  if (NUMBER.test(word)) return 'number';
  if (word.includes('/') || word[0] === '~') return 'path';
  return 'text';
}
