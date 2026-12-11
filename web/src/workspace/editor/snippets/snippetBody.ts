// biome-ignore-all lint/suspicious/noTemplateCurlyInString: VS Code snippet bodies use ${1:x}
import type { ProjectSnippet } from '../../../../../shared/protocol';
import { codeLang } from '../../../../../shared/text/codeLangs';

type Part = { out: string; plain: string; end: number };
const esc = (t: string) => t.replace(/[{}]/g, '\\$&');
const field = (n: string, text = '') => (text ? `\${${n}:${text.replace(/[{}]/g, '')}}` : `\${${n}}`);

// The index of the '}' closing a ${ whose body starts at j, past nested braces and escapes.
function closing(s: string, j: number): number {
  let depth = 1;
  for (let i = j; i < s.length; i++) {
    if (s[i] === '\\') i++;
    else if (s[i] === '{') depth++;
    else if (s[i] === '}' && --depth === 0) return i;
  }
  return s.length;
}

type Vars = Record<string, string>;
const plainPart = (t: string, end: number): Part => ({ out: esc(t), plain: t, end });

// ${n:...} or ${NAME:...} with its body from j: a field with the body's text, or the variable's value or default.
function placeholder(s: string, j: number, n: string | undefined, name: string, vars: Vars): Part {
  const inner = parse(s, j, vars, true);
  const end = inner.end + 1;
  if (n !== undefined) return { out: field(n, inner.plain), plain: inner.plain, end };
  return vars[name] !== undefined ? plainPart(vars[name], end) : { ...inner, end };
}

// The tab stop, placeholder, choice or variable starting at the '$' at i, or null for a plain '$'.
function dollar(s: string, i: number, vars: Vars): Part | null {
  const simple = /^\$(?:(\d+)|([A-Za-z_]\w*))/.exec(s.slice(i));
  if (simple) {
    const end = i + simple[0].length;
    return simple[1] !== undefined
      ? { out: field(simple[1]), plain: '', end }
      : plainPart(vars[simple[2]] ?? simple[2], end);
  }
  const braced = /^\$\{(?:(\d+)|([A-Za-z_]\w*))/.exec(s.slice(i));
  if (!braced) return null;
  const [, n, name] = braced;
  const j = i + braced[0].length;
  if (s[j] === ':') return placeholder(s, j + 1, n, name, vars);
  const choice = n !== undefined && s[j] === '|' ? s.indexOf('|}', j) : -1;
  if (choice > 0) {
    const first = s
      .slice(j + 1, choice)
      .split(',')[0]
      .replace(/\\(.)/g, '$1');
    return { out: field(n, first), plain: first, end: choice + 2 };
  }
  // ${1}, ${NAME} and transforms (${1/re/fmt/}), which insert the plain field or value.
  const end = closing(s, j) + 1;
  return n !== undefined ? { out: field(n), plain: '', end } : plainPart(vars[name] ?? name, end);
}

// One level of a VS Code snippet body: out is the CodeMirror template, plain the text it inserts. nested stops at '}'.
function parse(s: string, start: number, vars: Vars, nested: boolean): Part {
  let out = '';
  let plain = '';
  let i = start;
  while (i < s.length) {
    const c = s[i];
    if (nested && c === '}') break;
    const escaped = c === '\\' && '$}\\'.includes(s[i + 1] ?? '');
    const part = escaped ? plainPart(s[i + 1], i + 2) : c === '$' ? dollar(s, i, vars) : null;
    const p = part ?? plainPart(c, i + 1);
    out += p.out;
    plain += p.plain;
    i = p.end;
  }
  return { out, plain, end: i };
}

// A VS Code snippet body ($1, ${1:x}, ${1|a,b|}, $0, $NAME, ${NAME:default}, \$ escapes) as a CodeMirror snippet()
// template. Nested placeholders keep their text as the outer field; unknown variables insert their name.
export const cmTemplate = (body: string, vars: Record<string, string> = {}) => parse(body, 0, vars, false).out;

const VS_LANGS: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescriptreact',
  js: 'javascript',
  jsx: 'javascriptreact',
  py: 'python',
  sh: 'shellscript',
  md: 'markdown',
  rs: 'rust',
  kt: 'kotlin',
  rb: 'ruby',
  cs: 'csharp',
  env: 'dotenv',
};

// The VS Code language id of a file path, as a snippet's scope names it.
export function vsLang(path: string): string {
  const id = codeLang(path);
  return id ? (VS_LANGS[id] ?? id) : 'plaintext';
}

export const inScope = (s: ProjectSnippet, lang: string) => !s.scope?.length || s.scope.includes(lang);

const SCRIPT = ['typescript', 'typescriptreact', 'javascript', 'javascriptreact'];
const builtin = (name: string, prefix: string, body: string, scope: string[]) => ({
  name,
  prefix: [prefix],
  body,
  scope,
  description: name,
});

export const BUILTIN_SNIPPETS: ProjectSnippet[] = [
  builtin('Log to the console', 'log', 'console.log($1);$0', SCRIPT),
  builtin('For loop', 'for', 'for (let ${1:i} = 0; $1 < ${2:array}.length; $1++) {\n\t$0\n}', SCRIPT),
  builtin('For each', 'foreach', '${1:array}.forEach((${2:item}) => {\n\t$0\n});', SCRIPT),
  builtin('If statement', 'if', 'if (${1:condition}) {\n\t$0\n}', SCRIPT),
  builtin('Function', 'fn', 'function ${1:name}(${2:params}) {\n\t$0\n}', SCRIPT),
  builtin('Import', 'imp', "import { $2 } from '${1:module}';$0", SCRIPT),
  builtin('Code block', 'code', '```${1:lang}\n$0\n```', ['markdown']),
  builtin('Link', 'link', '[${1:text}](${2:url})$0', ['markdown']),
];

// The snippets for a file: the project's first, then the built-in ones, each only in its scope.
export const snippetsFor = (path: string, project: ProjectSnippet[]) => {
  const lang = vsLang(path);
  return [...project, ...BUILTIN_SNIPPETS].filter((s) => inScope(s, lang));
};
