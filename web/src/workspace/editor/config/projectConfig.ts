import { codeLang } from '../../../../../shared/text/codeLangs';
import { type Encoding, isEncoding } from '../../../../../shared/protocol';
import { api } from '../../../app/store';
import { apiUrl } from '../../../app/api';
import type { Eol, Indent } from '../commands';
import { type Editorconfig, type EditorconfigFile, editorconfigFor } from './editorconfig';

export type ProjectReply = { editorconfig: EditorconfigFile[]; settings: Record<string, unknown> };

// The editor values a project sets for one file; from names the file each came from.
export type ProjectConfig = {
  tabSize?: number;
  insertSpaces?: boolean;
  detectIndentation?: boolean;
  rulers?: number[];
  formatOnSave?: boolean;
  defaultFormatter?: string;
  eol?: Eol;
  insertFinalNewline?: boolean;
  trimTrailingWhitespace?: boolean;
  encoding?: Encoding;
  // .editorconfig set the indent, so it is not detected from the content.
  indentFixed?: boolean;
  from: Record<string, string>;
};

// VS Code language ids for the [python]-style blocks, where they differ from codeLang's.
const VSCODE_IDS: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescriptreact',
  js: 'javascript',
  jsx: 'javascriptreact',
  py: 'python',
  sh: 'shellscript',
  rs: 'rust',
  kt: 'kotlin',
  cs: 'csharp',
  rb: 'ruby',
  md: 'markdown',
  env: 'dotenv',
};

// VS Code formatter extension ids to the server's formatter ids.
const FORMATTERS: Record<string, string> = {
  'biomejs.biome': 'biome',
  'esbenp.prettier-vscode': 'prettier',
  'charliermarsh.ruff': 'ruff',
  'golang.go': 'gofmt',
  'rust-lang.rust-analyzer': 'rustfmt',
};

const SETTINGS = '.vscode/settings.json';

function fromSettings(c: ProjectConfig, s: Record<string, unknown>, from: string) {
  const set = <K extends keyof ProjectConfig>(key: K, value: ProjectConfig[K] | undefined) => {
    if (value === undefined) return;
    c[key] = value;
    c.from[key] = from;
  };
  const bool = (k: string) => (typeof s[k] === 'boolean' ? (s[k] as boolean) : undefined);
  const size = s['editor.tabSize'];
  set('tabSize', typeof size === 'number' && size > 0 ? size : undefined);
  set('insertSpaces', bool('editor.insertSpaces'));
  set('detectIndentation', bool('editor.detectIndentation'));
  const rulers = s['editor.rulers'];
  if (Array.isArray(rulers))
    set(
      'rulers',
      rulers
        .map((r) => (typeof r === 'number' ? r : (r as { column?: unknown })?.column))
        .filter((n): n is number => typeof n === 'number' && n > 0),
    );
  set('formatOnSave', bool('editor.formatOnSave'));
  const formatter = s['editor.defaultFormatter'];
  set('defaultFormatter', typeof formatter === 'string' ? FORMATTERS[formatter] : undefined);
  const eol = s['files.eol'];
  set('eol', eol === '\n' ? 'LF' : eol === '\r\n' ? 'CRLF' : undefined);
  set('insertFinalNewline', bool('files.insertFinalNewline'));
  set('trimTrailingWhitespace', bool('files.trimTrailingWhitespace'));
  set('encoding', isEncoding(s['files.encoding']) ? s['files.encoding'] : undefined);
}

const BOOLS: Record<string, boolean> = { true: true, false: false, space: true, tab: false };
const EOLS: Record<string, Eol> = { lf: 'LF', crlf: 'CRLF' };
// .editorconfig charsets; latin1 is written as Windows 1252, which holds every ISO 8859-1 printable character.
const CHARSETS: Record<string, Encoding> = {
  'utf-8': 'utf8',
  'utf-8-bom': 'utf8bom',
  latin1: 'windows1252',
  'utf-16le': 'utf16le',
  'utf-16be': 'utf16be',
};

function fromEditorconfig(c: ProjectConfig, { props, from }: Editorconfig) {
  const take = <K extends keyof ProjectConfig>(key: K, value: ProjectConfig[K] | undefined, prop: string) => {
    if (value === undefined) return;
    c[key] = value;
    c.from[key] = from[prop];
  };
  take('insertSpaces', BOOLS[props.indent_style], 'indent_style');
  const num = (k: string) => (Number(props[k]) > 0 ? Number(props[k]) : undefined);
  const size = num('indent_size') ?? (props.indent_size === 'tab' ? num('tab_width') : undefined);
  if (c.insertSpaces === false && num('tab_width')) take('tabSize', num('tab_width'), 'tab_width');
  else take('tabSize', size, num('indent_size') ? 'indent_size' : 'tab_width');
  if (props.indent_style || props.indent_size) c.indentFixed = true;
  take('eol', EOLS[props.end_of_line], 'end_of_line');
  take('insertFinalNewline', BOOLS[props.insert_final_newline], 'insert_final_newline');
  take('trimTrailingWhitespace', BOOLS[props.trim_trailing_whitespace], 'trim_trailing_whitespace');
  take('encoding', CHARSETS[props.charset], 'charset');
}

// VS Code's order for one file: .editorconfig over the language block over the workspace settings.
export function mergeConfig(reply: ProjectReply, path: string): ProjectConfig {
  const c: ProjectConfig = { from: {} };
  const settings = reply.settings ?? {};
  fromSettings(c, settings, SETTINGS);
  const lang = codeLang(path);
  const id = lang ? (VSCODE_IDS[lang] ?? lang) : 'plaintext';
  for (const [key, block] of Object.entries(settings))
    if (/^(\[[^\]]+\])+$/.test(key) && key.includes(`[${id}]`) && block && typeof block === 'object')
      fromSettings(c, block as Record<string, unknown>, `${SETTINGS} ${key}`);
  fromEditorconfig(c, editorconfigFor(reply.editorconfig ?? [], path));
  return c;
}

// The indent a file starts with: the project's over the browser's, detected from the content unless .editorconfig
// sets it or the project turns Detect Indentation off; from says where it came from.
export function indentConfig(c: ProjectConfig, browser: Indent) {
  const fallback = { spaces: c.insertSpaces ?? browser.spaces, size: c.tabSize ?? browser.size };
  return {
    fallback,
    detect: !c.indentFixed && c.detectIndentation !== false,
    from: c.from.tabSize ?? c.from.insertSpaces ?? 'Settings',
  };
}

// What a read file's text allows: an empty or ASCII file reads the same in UTF-8 and the single-byte encodings.
export type FileContent = 'empty' | 'ascii' | 'other';
export const contentOf = (text: string): FileContent =>
  !text ? 'empty' : /^[^\u0080-\uffff]*$/.test(text) ? 'ascii' : 'other';

export type EncodingFacts = {
  picked?: Encoding;
  read?: Encoding;
  content?: FileContent;
  project?: Encoding;
  projectFrom?: string;
};

// VS Code's order: a picked encoding, then the project's for a new file or one whose bytes read the same in it (for
// UTF-16 only an empty one), else the detected one; a BOM or bytes that are not UTF-8 keep the detected encoding.
export function resolveEncoding(f: EncodingFacts): { encoding: Encoding; from: string } {
  if (f.picked) return { encoding: f.picked, from: 'picked for this file' };
  const { project, read } = f;
  const plain = f.content === 'empty' || (f.content === 'ascii' && !project?.startsWith('utf16'));
  if (project && (!read || read === project || (read === 'utf8' && plain)))
    return { encoding: project, from: `from ${f.projectFrom}` };
  return { encoding: read ?? 'utf8', from: read ? 'detected from content' : 'from Settings' };
}

const TTL = 10_000;
const loaded = new Map<string, { at: number; config: Promise<ProjectConfig> }>();
const configs = new Map<string, ProjectConfig>();
const EMPTY: ProjectConfig = { from: {} };

// The file's project settings through GET /api/editor-config, read again after 10 s.
export function loadProjectConfig(path: string, chat?: string): Promise<ProjectConfig> {
  const q = `path=${encodeURIComponent(path)}`;
  const url = chat
    ? apiUrl(`/api/editor-config?chat=${encodeURIComponent(chat)}&${q}`)
    : api(`/api/editor-config?${q}`);
  const hit = loaded.get(url);
  if (hit && Date.now() - hit.at < TTL) return hit.config;
  const config = fetch(url)
    .then((r) => (r.ok ? (r.json() as Promise<ProjectReply>) : null))
    .then((r) => (r ? mergeConfig(r, path) : EMPTY))
    .catch(() => EMPTY)
    .then((c) => {
      configs.set(path, c);
      return c;
    });
  loaded.set(url, { at: Date.now(), config });
  return config;
}

// The last loaded project settings of a file, empty before its editor has opened.
export const projectConfig = (path: string) => configs.get(path) ?? EMPTY;
