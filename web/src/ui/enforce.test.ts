// Design system enforcement: features build UI from `ui` components (ListRow, Button, IconButton, SectionHeader) and
// the design language tokens (docs/design-system.md). Violations sit in enforce.baseline.json
// (file -> rule -> count) only while a migration is under way. The test fails when a count rises,
// a new file or rule appears, or a count falls without the baseline being lowered, so the baseline only shrinks.
// After a migration, lower the numbers by hand or run `ENFORCE_SHRINK=1 bun test src/ui/enforce.test.ts` in web/,
// which only ever lowers or removes entries.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'bun:test';
import ts from 'typescript';

type Counts = Record<string, Record<string, number>>;

const src = path.join(__dirname, '..');
const baselinePath = path.join(__dirname, 'enforce.baseline.json');

export const RULES = [
  'old-class', // a deleted system's class (btn, icon-btn, chip-btn, ui-row, ui-section, ui-card, ui-panel): use ListRow, Button or SectionHeader
  'inline-style', // style={{ … }}: use a class and tokens
  'title-attr', // title= on an intrinsic element: use Tooltip
  'aria-role', // role="dialog|tab|listbox|menu": use Dialog, Tabs, QuickPick or Menu
  'css-px', // px other than 1px in features/*.css (media conditions exempt): use spacing and size tokens
  'css-old-token', // a deleted token (--sp-*, --fs-*, --type-*, --size-*, --control-*, --radius*, --font, --mono, old surfaces, --dur*, --ease)
  'css-old-class', // a selector for a deleted system's class: style the ListRow, Button or SectionHeader classes
  'css-radius', // literal border-radius: use --r-*
  'css-shadow', // literal box-shadow: use --shadow-*
  'css-colour', // #hex, rgb(), rgba(), hsl() or a named colour: use colour tokens
  'css-duration', // literal duration in transition or animation: use --t-quick, --t-open or the motion tokens
  'css-z', // numeric z-index: use --z-*
  'css-part-padding', // horizontal padding on a ListRow, SectionHeader or SegmentedControl: they apply --pane-inset
  'css-opacity', // a raw opacity on a disabled state: use var(--disabled)
  'ad-hoc-header', // a feature class ending in -head, -header or -title: use PageHeader or SectionHeader
  'raw-svg', // an intrinsic <svg>: use Icon or a ui chart
  'local-part', // a component named like a design-system part (…Chart, …Tile, …Meter): use the ui one
] as const;

const LOCAL_PART = /^(?:[A-Z]\w*)?(?:Chart|Plot|Bars|Sparkline|Legend|Axis|Tile|Card|Meter|Gauge|Timeline)$/;

const walk = (dir: string, keep: (name: string) => boolean, skipDir = (_: string) => false): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return skipDir(p) ? [] : walk(p, keep, skipDir);
    return keep(e.name) ? [p] : [];
  });

const ROLES = new Set(['dialog', 'tab', 'listbox', 'menu']);
const OLD_CLASS = /(?<![\w-])(btn|icon-btn|chip-btn|ui-row|ui-section|ui-card|ui-panel)(?:-[\w-]+)?(?![\w-])/g;
// The last compound of a selector names a shared part that applies --pane-inset itself.
const PART = /\.(?:lr|sh|sh-head|seg|seg-item)(?![\w-])[^\s>+~]*$/;
const OLD_TOKEN =
  /var\(--(sp-\d|fs-|type-|size-|control-|radius|font-serif|font-doc|font\)|mono\)|font-mono|bg\)|surface\)|raised\)|sunken\)|group-card\)|hover\)|selected\)|dur\b|dur-|ease\))/g;

/** String literals in a className value: "a b", {'a'}, {cx('a', x && 'b')}, {`a ${b}`}. */
const literals = (node: ts.Node): string[] => {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isTemplateExpression(node))
    return [node.head.text, ...node.templateSpans.flatMap((t) => [...literals(t.expression), t.literal.text])];
  const out: string[] = [];
  ts.forEachChild(node, (c) => void out.push(...literals(c)));
  return out;
};

/** TSX rules for one source file. */
export function scanTsx(code: string, name = 'x.tsx'): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (rule: string) => (out[rule] = (out[rule] ?? 0) + 1);
  const sf = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const visit = (node: ts.Node) => {
    const fn = (n?: ts.Node) =>
      !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || (ts.isCallExpression(n) && n.arguments.some(fn)));
    if (
      (ts.isFunctionDeclaration(node) && node.name && LOCAL_PART.test(node.name.text)) ||
      (ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        LOCAL_PART.test(node.name.text) &&
        fn(node.initializer))
    )
      add('local-part');
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      if (tag === 'svg') add('raw-svg');
      const intrinsic = /^[a-z]/.test(tag) && !tag.includes('.');
      for (const a of node.attributes.properties) {
        if (!ts.isJsxAttribute(a) || a.name.getText(sf) !== 'className' || !a.initializer) continue;
        for (const lit of literals(a.initializer)) {
          for (const _ of lit.matchAll(OLD_CLASS)) add('old-class');
          for (const c of lit.split(/\s+/)) if (/^[a-z][\w-]*-(?:head|header|title)$/.test(c)) add('ad-hoc-header');
        }
      }
      for (const a of node.attributes.properties) {
        if (!ts.isJsxAttribute(a)) continue;
        const attr = a.name.getText(sf);
        const init = a.initializer;
        if (
          attr === 'style' &&
          init &&
          ts.isJsxExpression(init) &&
          init.expression &&
          ts.isObjectLiteralExpression(init.expression)
        )
          add('inline-style');
        if (attr === 'title' && intrinsic) add('title-attr');
        if (attr === 'role' && init) {
          const lit = ts.isStringLiteral(init)
            ? init
            : ts.isJsxExpression(init) && init.expression && ts.isStringLiteralLike(init.expression)
              ? init.expression
              : undefined;
          if (lit && ROLES.has(lit.text)) add('aria-role');
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

const NAMED = new Set(
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.split(
    ' ',
  ),
);

/** Strips var(...) calls, including nested ones, so token references never count as literals. */
const stripVars = (v: string): string => {
  let prev = '';
  while (prev !== v) {
    prev = v;
    v = v.replace(/var\([^()]*\)/g, '');
  }
  return v;
};

/** CSS rules for one features/*.css file: declarations only, so selectors and @media conditions never count. */
export function scanCss(css: string): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (rule: string, n = 1) => n && (out[rule] = (out[rule] ?? 0) + n);
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/^\s*@/.test(m[1]) || !/(?:^|;)\s*padding(?:-left|-right|-inline[-\w]*)?\s*:/.test(m[2])) continue;
    const sels = m[1].split(',').map((s) => s.trim().replace(/:[\w-]+(?:\([^()]*\))?/g, ''));
    if (sels.some((s) => PART.test(s))) add('css-part-padding');
  }
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    if (
      !/^\s*@/.test(m[1]) &&
      /:disabled|\[(?:aria-)?disabled|[.-]disabled(?![\w-])/.test(m[1].replace(/:not\([^()]*\)/g, '')) &&
      /(?:^|;)\s*opacity\s*:(?!\s*var\(--disabled\)\s*(?:;|$))/.test(m[2])
    )
      add('css-opacity');
  for (const m of text.matchAll(/([^{}]+)\{/g))
    if (!/^\s*@/.test(m[1]))
      add(
        'css-old-class',
        [
          ...m[1]
            .replace(/:[\w-]+(?=\()/g, '')
            .matchAll(
              /\.(btn|icon-btn|chip-btn|ui-row|ui-section|ui-card|ui-panel)(?![\w-])|\.(?:ui-row|ui-section|ui-card|ui-panel)-[\w-]+/g,
            ),
        ].length,
      );
  for (const m of text.matchAll(/([-\w]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
    const prop = m[1].toLowerCase();
    const value = m[2].replace(/"[^"]*"|'[^']*'/g, '""').replace(/url\([^)]*\)/g, '');
    add('css-old-token', [...value.matchAll(OLD_TOKEN)].length);
    add('css-px', [...value.matchAll(/(?<![\w.-])-?(\d*\.?\d+)px\b/g)].filter((p) => Number(p[1]) !== 1).length);
    const bare = stripVars(value);
    if (/radius$/.test(prop) && /(?<![\w-])(?!0(?![.\d]))\d*\.?\d+/.test(bare)) add('css-radius');
    if (prop === 'box-shadow' && !/^\s*(none|inherit|initial|unset)?\s*(!important)?\s*$/.test(bare)) add('css-shadow');
    const colours =
      [...value.matchAll(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/gi)].length +
      [...value.replace(/--[-\w]+/g, '').matchAll(/(?<![-\w])[a-z]+(?![-\w(])/gi)].filter((w) =>
        NAMED.has(w[0].toLowerCase()),
      ).length;
    add('css-colour', colours);
    if (
      /^(transition|animation)(-duration|-delay)?$/.test(prop) &&
      /(?<![-\w])(?:\d*\.)?\d+m?s\b/.test(bare.replace(/(?<![\d.])0m?s\b/g, ''))
    )
      add('css-duration');
    if (prop === 'z-index' && /^\s*-?\d/.test(value)) add('css-z');
  }
  return out;
}

const rel = (f: string) => path.relative(src, f).split(path.sep).join('/');

function scanAll(): Counts {
  const counts: Counts = {};
  const put = (file: string, c: Record<string, number>) => {
    if (Object.keys(c).length)
      counts[file] = Object.fromEntries(Object.entries(c).sort(([a], [b]) => a.localeCompare(b)));
  };
  const tsx = walk(
    src,
    (n) => /\.tsx$/.test(n) && !/\.test\.tsx$/.test(n),
    (d) => d === path.join(src, 'ui'),
  );
  for (const f of tsx) put(rel(f), scanTsx(readFileSync(f, 'utf8'), f));
  for (const f of walk(path.join(src, 'styles', 'features'), (n) => n.endsWith('.css')))
    put(rel(f), scanCss(readFileSync(f, 'utf8')));
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

const write = (c: Counts) => writeFileSync(baselinePath, JSON.stringify(c, null, 2) + '\n');

it('feature files only shrink their enforcement baseline', () => {
  const actual = scanAll();
  if (!existsSync(baselinePath)) write(actual);
  let baseline: Counts = JSON.parse(readFileSync(baselinePath, 'utf8'));
  if (process.env.ENFORCE_SHRINK) {
    const lowered: Counts = {};
    for (const [file, rules] of Object.entries(baseline)) {
      const kept = Object.fromEntries(
        Object.entries(rules).flatMap(([rule, n]) => {
          const now = actual[file]?.[rule] ?? 0;
          return now ? [[rule, Math.min(n, now)]] : [];
        }),
      );
      if (Object.keys(kept).length) lowered[file] = kept;
    }
    write(lowered);
    baseline = lowered;
  }
  const problems: string[] = [];
  for (const file of new Set([...Object.keys(actual), ...Object.keys(baseline)])) {
    for (const rule of new Set([...Object.keys(actual[file] ?? {}), ...Object.keys(baseline[file] ?? {})])) {
      const now = actual[file]?.[rule] ?? 0;
      const was = baseline[file]?.[rule] ?? 0;
      if (now > was)
        problems.push(`${file} ${rule}: ${now} violations, baseline allows ${was}; use the ui components and tokens`);
      if (now < was)
        problems.push(`${file} ${rule}: down to ${now} from ${was}; lower enforce.baseline.json to ${now}`);
    }
  }
  expect(problems).toEqual([]);
});

it('uses Button, not hand-made link or wk-act buttons, anywhere outside ui/', () => {
  const tsx = walk(
    src,
    (n) => /\.tsx$/.test(n) && !/\.test\.tsx$/.test(n),
    (d) => d === path.join(src, 'ui'),
  );
  const raw = tsx.flatMap((f) =>
    readFileSync(f, 'utf8')
      .split('\n')
      .flatMap((line, i) => (/<button className="link"|"wk-act"/.test(line) ? [`${rel(f)}:${i + 1}`] : [])),
  );
  expect(raw).toEqual([]);
});

it('every rule id fires on a sample', () => {
  const tsx = scanTsx(
    `const A = () => <div role="dialog" title="x" style={{ color: 'red' }} className="ui-row lr x-head"><button className={cx('btn', on && 'icon-btn-sm')} /><input /><select /><textarea /><kbd>K</kbd><Foo title="ok" role="tab" style={s} className={"bt " + x} /></div>;`,
  );
  expect(tsx).toEqual({
    'ad-hoc-header': 1,
    'aria-role': 2,
    'inline-style': 1,
    'old-class': 3,
    'title-attr': 1,
  });
  const parts = scanTsx(`
    function ValueChart() { return <svg><path /></svg>; }
    const TripCard = () => <div />;
    const UsageMeter = memo(function M() { return null; });
    const ChartCard = 3;
    const Page = () => <LineChart points={p} />;
  `);
  expect(parts).toEqual({ 'local-part': 3, 'raw-svg': 1 });
  expect(
    scanTsx(`import { LineChart, StatTile } from '../ui'; const P = () => <><LineChart /><StatTile /></>;`),
  ).toEqual({});
  const css = scanCss(`
    /* 9px #fff in a comment */
    @media (max-width: 700px) { .a:hover { padding: 4px 1px; margin: 0 -1px; } }
    .lr .btn, .ui-row-title:hover, .lr { padding: var(--sp-4) var(--space-4); font: var(--fs-sm) var(--font); background: var(--surf-bg); }
    .b { border-radius: 6px; border-top-left-radius: var(--r-control); border-radius: 0; box-shadow: 0 1px 2px rgba(0,0,0,.2); box-shadow: var(--shadow-1); }
    .c { color: #abc; background: white; border-color: transparent currentColor; outline-color: var(--green); background: hsl(1 2% 3%); }
    .d { transition: opacity 120ms ease; transition: opacity var(--t-quick); animation: spin 1s linear infinite; transition-delay: 0s; z-index: 10; z-index: var(--z-menu); }
    .x .lr, .y { padding-left: 0; } .sh-head:hover { padding: 0; } .lr .z { padding: 0; } .lr { --pane-inset: 0; padding-top: 0; }
    .e:disabled { opacity: 0.5; } .f-disabled { opacity: var(--disabled); } .g:hover:not(:disabled) { opacity: 0.8; }
  `);
  expect(css).toEqual({
    'css-colour': 4,
    'css-duration': 2,
    'css-old-class': 2,
    'css-old-token': 3,
    'css-opacity': 1,
    'css-part-padding': 3,
    'css-px': 3,
    'css-radius': 1,
    'css-shadow': 1,
    'css-z': 1,
  });
  expect(Object.keys({ ...tsx, ...parts, ...css }).sort()).toEqual([...RULES].sort());
});

const designDoc = path.join(src, '..', '..', 'docs', 'design-system.md');

/** Exported components (PascalCase `export function` or `export const`) in one ui file that the doc never names. */
export const undocumented = (code: string, doc: string): string[] =>
  [...code.matchAll(/^export (?:function|const) ([A-Z]\w*[a-z]\w*)\b/gm)]
    .map((m) => m[1])
    .filter((n) => !new RegExp(`\\b${n}\\b`).test(doc));

it('names every exported ui component in docs/design-system.md', () => {
  const doc = readFileSync(designDoc, 'utf8');
  const files = walk(path.join(src, 'ui'), (n) => /\.tsx$/.test(n) && !/\.test\.tsx$/.test(n));
  const missing = files.flatMap((f) => undocumented(readFileSync(f, 'utf8'), doc).map((n) => `${rel(f)} ${n}`));
  expect(missing).toEqual([]);
});

it('undocumented finds exported components the doc does not name', () => {
  const code = `export function Hl() {}\nexport const Patch = () => null;\nexport const GAPS = [];\nfunction Local() {}\nexport function useTick() {}\nexport const Kbd = () => null;`;
  expect(undocumented(code, '### Kbd\n`Hlx` and `Patch`')).toEqual(['Hl']);
});
