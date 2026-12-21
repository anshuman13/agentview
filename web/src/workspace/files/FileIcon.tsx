import { Icon, PathIcon } from '../../ui/Icon';
import { GLYPHS } from './fileGlyphs';

// Coloured file and folder icons in the style of the file-icons theme (VS Code "File & Folder Icons"): its palette,
// its brand glyphs where it uses file-icons or MFixx, and the matching codicon where it uses Octicons.
const C = {
  blue: '#6a9fb5',
  lightBlue: '#9dc0ce',
  darkBlue: '#46788d',
  yellow: '#f4bf75',
  darkYellow: '#ee9e2e',
  orange: '#d28445',
  lightOrange: '#e1ad83',
  darkOrange: '#a35f27',
  red: '#ac4142',
  lightRed: '#c97071',
  green: '#90a959',
  lightGreen: '#b2c38b',
  cyan: '#75b5aa',
  darkCyan: '#4d9085',
  purple: '#aa759f',
  darkPurple: '#825078',
  maroon: '#8f5536',
  pink: '#ff4ddb',
  grey: '#9da5b4',
};

// A glyph key from GLYPHS, else a codicon name, and its colour.
export type Kind = { glyph?: string; icon?: string; color: string };
const g = (glyph: string, color: string): Kind => ({ glyph, color });
const i = (icon: string, color: string): Kind => ({ icon, color });

export const BY_NAME: Record<string, Kind> = {
  'package.json': g('npm', C.red),
  'package-lock.json': g('npm', C.red),
  'yarn.lock': g('yarn', C.blue),
  'pnpm-lock.yaml': i('lock', C.orange),
  'bun.lock': i('lock', C.orange),
  'bun.lockb': i('lock', C.orange),
  'cargo.toml': i('package', C.lightOrange),
  'cargo.lock': i('package', C.darkOrange),
  'poetry.lock': i('lock', C.blue),
  'uv.lock': i('lock', C.blue),
  'go.sum': i('lock', C.blue),
  'go.mod': g('go', C.darkBlue),
  dockerfile: i('package', C.darkBlue),
  makefile: i('checklist', C.yellow),
  license: i('law', C.blue),
  gradlew: g('gradle', C.darkPurple),
  '.gitignore': i('git-commit', C.red),
  '.gitattributes': i('git-commit', C.red),
  '.gitmodules': i('git-commit', C.red),
  '.editorconfig': g('editorconfig', C.grey),
  '.npmrc': g('npm', C.red),
  '.nvmrc': g('config', C.green),
  '.prettierrc': g('config', C.purple),
  '.eslintrc': g('config', C.purple),
  'vite.config': g('vite', C.yellow),
  'vitest.config': g('vite', C.green),
};

export const BY_EXT: [RegExp, Kind][] = [
  [/^readme\.mdx?$/i, i('book', C.blue)],
  [/\.mdx?$/i, i('markdown', C.blue)],
  [/\.(test|spec)\.tsx?$/i, g('test-ts', C.blue)],
  [/\.tsx$/i, g('tsx', C.lightBlue)],
  [/\.ts$/i, g('ts', C.blue)],
  [/\.jsx$/i, g('jsx', C.blue)],
  [/\.(js|mjs|cjs)$/i, g('js', C.yellow)],
  [/\.json[c5l]?$/i, g('json', C.cyan)],
  [/\.css$/i, g('css', C.blue)],
  [/\.(scss|sass|less)$/i, g('css', C.pink)],
  [/\.html?$/i, g('html', C.orange)],
  [/\.(vue|svelte|astro)$/i, i('code', C.lightGreen)],
  [/\.py$/i, g('python', C.darkBlue)],
  [/\.go$/i, g('go', C.blue)],
  [/\.rs$/i, i('file-code', C.maroon)],
  [/\.swift$/i, i('file-code', C.orange)],
  [/\.kts$/i, g('kotlin', C.orange)],
  [/\.kt$/i, g('kotlin', C.darkBlue)],
  [/\.java$/i, g('java', C.purple)],
  [/\.(c|h)$/i, g('c', C.blue)],
  [/\.cs$/i, g('csharp', C.blue)],
  [/\.(cc|cpp|hpp|rb)$/i, i('file-code', C.red)],
  [/\.(sh|bash|zsh|fish)$/i, g('terminal', C.purple)],
  [/\.(bat|ps1)$/i, g('terminal', C.blue)],
  [/\.ya?ml$/i, g('yaml', C.red)],
  [/\.toml$/i, g('toml', C.green)],
  [/\.(ini|cfg|conf)$/i, g('config', C.yellow)],
  [/\.properties$/i, g('config', C.purple)],
  [/\.gradle$/i, g('gradle', C.blue)],
  [/\.sql$/i, g('sql', C.orange)],
  [/\.(db|sqlite3?)$/i, g('sqlite', C.purple)],
  [/\.svg$/i, g('svg', C.darkYellow)],
  [/\.(png|jpe?g|gif|webp|ico|bmp|avif)$/i, i('file-media', C.orange)],
  [/\.(mp4|mov|webm)$/i, i('device-camera-video', C.darkBlue)],
  [/\.(woff2?|ttf|otf)$/i, g('font', C.darkBlue)],
  [/\.pdf$/i, i('file-pdf', C.red)],
  [/\.(zip|tar|gz|tgz|bz2|7z|rar|apk)$/i, i('file-zip', C.darkBlue)],
  [/\.(lock|lockb)$/i, i('lock', C.orange)],
  [/\.env(\..*)?$/i, g('config', C.yellow)],
  [/\.patch$/i, g('patch', C.green)],
  [/\.diff$/i, g('diff', C.orange)],
  [/\.(txt|log)$/i, i('file-text', C.blue)],
  [/\.csv$/i, i('graph', C.lightRed)],
  [/\.(xml|plist|graphql|gql|prisma|proto)$/i, i('code', C.darkCyan)],
];

const FILE: Kind = i('file', C.grey);

export function kindOf(name: string): Kind {
  const base = (name.split('/').pop() ?? name).toLowerCase();
  const named = BY_NAME[base] ?? BY_NAME[base.replace(/\.[^.]*$/, '')];
  if (named) return named;
  for (const [re, kind] of BY_EXT) if (re.test(base)) return kind;
  return FILE;
}

const FOLDERS: [RegExp, string][] = [
  [/^\.git(hub)?$|^\.husky$/, C.red],
  [/^node_modules$/, C.green],
  [/^(docs?|wiki)$/, C.yellow],
  [/^(tests?|__tests__|e2e|specs?|fixtures)$/, C.lightRed],
  [/^(scripts?|bin|tools)$/, C.purple],
  [/^(assets|images?|icons?|img|public|static|media|res)$/, C.orange],
  [/^(styles?|css|themes?)$/, C.pink],
  [/^(dist|build|out|target|coverage|gen|generated)$/, C.maroon],
  [/^\.|^(config|settings)$/, C.darkCyan],
  [/^(android|ios|app)$/, C.green],
  [/^(server|api|http|host)$/, C.purple],
  [/^(shared|lib|common|packages)$/, C.cyan],
  [/^(data|db|migrations)$/, C.cyan],
];

export function folderColor(name: string): string {
  const base = name.toLowerCase();
  return FOLDERS.find(([re]) => re.test(base))?.[1] ?? C.blue;
}

const FOLDER = [{ d: 'M1 3.5a1 1 0 0 1 1-1h3.6l1.5 1.5H14a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1z' }];
const FOLDER_OPEN = [
  { d: 'M1 3.5a1 1 0 0 1 1-1h3.6l1.5 1.5H13a1 1 0 0 1 1 1V6H4.3a1.2 1.2 0 0 0-1.1.8L1 12.5z', dim: true },
  { d: 'M3.4 7.4A1 1 0 0 1 4.3 7H15a.6.6 0 0 1 .6.8l-1.9 5a1 1 0 0 1-.9.7H1.4z' },
];

export function FileIcon({ name, dir, open }: { name: string; dir?: boolean; open?: boolean }) {
  if (dir)
    return (
      <PathIcon className="fi" viewBox="0 0 16 16" paths={open ? FOLDER_OPEN : FOLDER} color={folderColor(name)} />
    );
  const k = kindOf(name);
  const glyph = k.glyph && GLYPHS[k.glyph];
  if (!glyph) return <Icon name={k.icon ?? 'file'} small color={k.color} />;
  // The glyph's ink at 13px in the 16px box, as large as a codicon's.
  const [w, h, d] = glyph;
  const pad = (Math.max(w, h) * 1.5) / 13;
  return (
    <PathIcon
      className="fi"
      viewBox={`${-pad} ${-pad} ${w + 2 * pad} ${h + 2 * pad}`}
      paths={[{ d }]}
      color={k.color}
    />
  );
}
