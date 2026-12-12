export type EditorconfigFile = { dir: string; text: string };
type Section = { glob: string; props: Record<string, string> };

// The root flag and the [glob] sections of one .editorconfig; keys and values lowercased, # and ; lines skipped.
export function parseEditorconfig(text: string) {
  let root = false;
  const sections: Section[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#' || line[0] === ';') continue;
    const head = /^\[(.*)\]$/.exec(line);
    if (head) {
      sections.push({ glob: head[1], props: {} });
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const value = line
      .slice(eq + 1)
      .trim()
      .toLowerCase();
    const section = sections.at(-1);
    if (section) section.props[key] = value;
    else if (key === 'root') root = value === 'true';
  }
  return { root, sections };
}

const escapeRe = (c: string) => c.replace(/[.+^$()|\\/[\]{}*?]/g, '\\$&');

function numberRange(a: number, b: number) {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  if (hi - lo > 1000) return '-?\\d+';
  return `(?:${Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).join('|')})`;
}

const WILDCARDS: Record<string, string> = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' };
const TOKEN = /\\(.)|\[(!?)([^\]]+)\]|\{(-?\d+)\.\.(-?\d+)\}|\*\*\/|\*\*|[*?{},]|[\s\S]/g;

// An EditorConfig glob as a regular expression over a path relative to the file's folder: a glob without a slash
// matches the file name in any folder; *, **, ?, [seq], [!seq], {a,b} and {1..3}.
export function globRegExp(glob: string): RegExp {
  const g = glob.startsWith('/') ? glob.slice(1) : glob.includes('/') ? glob : `**/${glob}`;
  let braces = 0;
  const brace = (t: string) => {
    if (t === '{') {
      braces++;
      return '(?:';
    }
    if (!braces) return escapeRe(t);
    if (t === ',') return '|';
    braces--;
    return ')';
  };
  const re = g.replace(TOKEN, (t, esc?: string, not?: string, set?: string, lo?: string, hi?: string) => {
    if (esc !== undefined) return escapeRe(esc);
    if (set !== undefined) return `[${not ? '^' : ''}${set}]`;
    if (lo !== undefined) return numberRange(Number(lo), Number(hi));
    if (t in WILDCARDS) return WILDCARDS[t];
    return '{},'.includes(t) ? brace(t) : escapeRe(t);
  });
  return new RegExp(`^${re}$`);
}

export type Editorconfig = { props: Record<string, string>; from: Record<string, string> };

function apply(out: Editorconfig, props: Record<string, string>, name: string) {
  for (const [k, v] of Object.entries(props)) {
    if (v === 'unset') {
      delete out.props[k];
      delete out.from[k];
    } else {
      out.props[k] = v;
      out.from[k] = name;
    }
  }
}

// The properties for a project path from its .editorconfig chain (nearest first): farther files first, later
// sections over earlier ones, nothing past a file with root = true; "unset" removes a property.
export function editorconfigFor(files: EditorconfigFile[], path: string): Editorconfig {
  const parsed = files.map((f) => ({ ...f, ...parseEditorconfig(f.text) }));
  const top = parsed.findIndex((f) => f.root);
  const chain = top < 0 ? parsed : parsed.slice(0, top + 1);
  const out: Editorconfig = { props: {}, from: {} };
  const scoped = chain.reverse().filter((f) => !f.dir || path.startsWith(`${f.dir}/`));
  for (const f of scoped) {
    const rel = f.dir ? path.slice(f.dir.length + 1) : path;
    for (const s of f.sections)
      if (globRegExp(s.glob).test(rel)) apply(out, s.props, f.dir ? `${f.dir}/.editorconfig` : '.editorconfig');
  }
  return out;
}
