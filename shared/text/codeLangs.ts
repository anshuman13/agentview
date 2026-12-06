// Code language ids for fence tags and file names, shared by web (codeHighlight.tsx) and Android (Highlight.kt codeLang).
const ALIASES: Record<string, string[]> = {
  ts: ['ts', 'mts', 'cts', 'typescript'],
  tsx: ['tsx'],
  js: ['js', 'mjs', 'cjs', 'javascript', 'node'],
  jsx: ['jsx'],
  py: ['py', 'pyi', 'python', 'python3'],
  json: ['json', 'jsonc', 'json5', 'jsonl'],
  yaml: ['yaml', 'yml'],
  toml: ['toml'],
  sh: ['sh', 'bash', 'zsh', 'fish', 'shell', 'console', 'shellscript'],
  sql: ['sql', 'psql', 'postgres', 'postgresql', 'sqlite'],
  go: ['go', 'golang'],
  rs: ['rs', 'rust'],
  kt: ['kt', 'kts', 'kotlin', 'gradle'],
  java: ['java'],
  swift: ['swift'],
  c: ['c', 'h'],
  cpp: ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'c++'],
  cs: ['cs', 'csharp', 'c#'],
  rb: ['rb', 'ruby', 'gemfile', 'rakefile'],
  php: ['php'],
  html: ['html', 'htm', 'vue', 'svelte'],
  xml: ['xml', 'svg', 'plist'],
  css: ['css'],
  scss: ['scss', 'less', 'sass'],
  md: ['md', 'markdown', 'mdx'],
  diff: ['diff', 'patch'],
  dockerfile: ['dockerfile', 'docker', 'containerfile'],
  makefile: ['makefile', 'make', 'mk'],
  ini: ['ini', 'cfg', 'conf', 'properties', 'editorconfig', 'gitconfig'],
  env: ['env', 'dotenv'],
};

const BY_ALIAS = new Map(Object.entries(ALIASES).flatMap(([id, names]) => names.map((n) => [n, id] as const)));

// The language id of a fence tag ("typescript") or a file path ("src/a.ts", "Dockerfile", ".env.local"), or null.
export function codeLang(tagOrPath: string): string | null {
  const name = tagOrPath.trim().toLowerCase().split('/').pop() ?? '';
  if (!name) return null;
  if (name === '.env' || name.startsWith('.env.')) return 'env';
  const alias = BY_ALIAS.get(name);
  if (alias !== undefined) return alias;
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  const base = name.slice(0, dot);
  if (base === 'dockerfile' || base === 'makefile') return BY_ALIAS.get(base) ?? null;
  return BY_ALIAS.get(name.slice(dot + 1)) ?? null;
}

export const CODE_LANGS = Object.keys(ALIASES);
