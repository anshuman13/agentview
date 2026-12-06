import { Icon } from '../../ui/Icon';

// Quiet file-type glyphs: one codicon per kind, in the muted text colour (VS Code's codicon file icons).
type Kind = string;

export const BY_NAME: Record<string, Kind> = {
  'package.json': 'json',
  'package-lock.json': 'json',
  'yarn.lock': 'lock',
  'pnpm-lock.yaml': 'lock',
  'cargo.lock': 'lock',
  'poetry.lock': 'lock',
  'uv.lock': 'lock',
  'go.sum': 'lock',
  dockerfile: 'package',
  makefile: 'tools',
  license: 'law',
  '.gitignore': 'git-commit',
  '.gitattributes': 'git-commit',
  '.npmrc': 'settings-gear',
  '.nvmrc': 'settings-gear',
  '.editorconfig': 'settings-gear',
  '.prettierrc': 'settings-gear',
  '.eslintrc': 'settings-gear',
};

export const BY_EXT: [RegExp, Kind][] = [
  [/^readme\.mdx?$/i, 'book'],
  [/\.mdx?$/i, 'markdown'],
  [/\.tsx?$/i, 'file-code'],
  [/\.(jsx?|mjs|cjs)$/i, 'file-code'],
  [/\.json[c5]?$/i, 'json'],
  [/\.(css|scss|sass|less)$/i, 'symbol-color'],
  [/\.(html?|vue|svelte|astro)$/i, 'code'],
  [/\.py$/i, 'file-code'],
  [/\.go$/i, 'file-code'],
  [/\.rs$/i, 'file-code'],
  [/\.swift$/i, 'file-code'],
  [/\.kts?$/i, 'file-code'],
  [/\.(java|rb|c|cc|cpp|h|hpp|cs)$/i, 'file-code'],
  [/\.(sh|bash|zsh|fish|bat|ps1)$/i, 'terminal'],
  [/\.ya?ml$/i, 'settings'],
  [/\.(toml|ini|cfg|conf|properties)$/i, 'settings-gear'],
  [/\.sql$/i, 'database'],
  [/\.(png|jpe?g|gif|svg|webp|ico|bmp|avif)$/i, 'file-media'],
  [/\.pdf$/i, 'file-pdf'],
  [/\.(zip|tar|gz|tgz|bz2|7z|rar)$/i, 'file-zip'],
  [/\.(lock|lockb)$/i, 'lock'],
  [/\.env(\..*)?$/i, 'settings-gear'],
  [/\.(txt|log|csv)$/i, 'file-text'],
  [/\.(xml|plist|graphql|gql|prisma|proto)$/i, 'code'],
];

export function kindOf(name: string): Kind {
  const base = name.split('/').pop() ?? name;
  const named = BY_NAME[base.toLowerCase()] ?? BY_NAME[base.toLowerCase().replace(/\..*$/, '')];
  if (named) return named;
  for (const [re, kind] of BY_EXT) if (re.test(base)) return kind;
  return 'file';
}

export function FileIcon({ name, dir, open }: { name: string; dir?: boolean; open?: boolean }) {
  return <Icon name={dir ? (open ? 'folder-opened' : 'folder') : kindOf(name)} small />;
}
