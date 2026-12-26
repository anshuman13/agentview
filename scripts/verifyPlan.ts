// Which checks a set of changed files needs; scripts/verify.ts runs them. Pure over `Repo`, so the test uses a made-up one.
import path from 'node:path';

export type Repo = { files: string[]; read: (file: string) => string };
export type Check = { name: string; dir: string; cmd: string[]; why: string };

const KT_MAIN = 'android/app/src/main/kotlin/';
const KT_TEST = 'android/app/src/test/kotlin/';
const RS_APP = 'desktop/app/src/';
// The Rust and Android builds run beside the tests and slow them down, past the 5 seconds a test has by default.
const TEST_LIMIT = ['--timeout', '30000'];
const isTs = (f: string) => /^(server|shared|assistant|scripts)\/.*\.ts$|^[^/]+\.ts$/.test(f);
const isTest = (f: string) => f.endsWith('.test.ts');
// A change in one of these can break any TypeScript check.
const TS_SETUP =
  /^(package\.json|bun\.lock|bunfig\.toml|biome\.json|test-setup\.ts)$|^(server|shared|assistant)\/(package\.json|bunfig\.toml|tsconfig\.json)$/;
// Nothing in the checks reads these.
const NO_CHECK = /^docs\/|^\.(claude|mekk|agentview|github)\/|^[^/]+\.md$|^LICENSE$|^\.git[^/]*$/;
// These read the sources of several apps, so no import leads to them.
const SCANS_SOURCES = ['shared/folderSize.test.ts', 'shared/protocolParity.test.ts', 'scripts/rawColours.test.ts'];

// The files a TypeScript file imports, with `./x.js` and `./x` read as `x.ts`.
function imports(file: string, text: string): string[] {
  return [...text.matchAll(/(?:from|import|import\()\s*'(\.[^']+)'/g)].map((m) =>
    path.posix.join(path.posix.dirname(file), m[1]).replace(/\.js$|(?<!\.\w+)$/, '.ts'),
  );
}

// The names a test uses for a data file: a shared fixture goes by its name alone, anything else by its file name.
function mentions(file: string): string[] {
  const fixture = file.match(/^shared\/fixtures\/([^/.]+)/)?.[1];
  return fixture
    ? [`'${fixture}'`, `"${fixture}"`, `${fixture}.json`, `fixtures/${fixture}`]
    : [path.posix.basename(file)];
}

const kotlinName = (file: string) =>
  file.replace(KT_MAIN, '').replace(KT_TEST, '').replace(/\.kt$/, '').replaceAll('/', '.');

type Selection = {
  files: Set<string>;
  tests: Set<string>;
  // Areas whose tests all run.
  wholeTests: Set<string>;
  types: Set<string>;
  // Rust test filters, `hubstore` for that crate, `*` for everything.
  modules: Set<string>;
  // Gradle test filters, `*` for everything.
  packages: Set<string>;
  // The changed files behind each kind of check.
  why: Record<string, Set<string>>;
};

function formatCommand(sel: Selection): string[] | undefined {
  const because = [...(sel.why.format ?? [])];
  if (because.some((f) => !isTs(f) || TS_SETUP.test(f))) return ['bunx', 'biome', 'format', '.'];
  const own = because.filter((f) => sel.files.has(f));
  return own.length ? ['bunx', 'biome', 'format', ...own] : undefined;
}

function testPaths(sel: Selection, area: string): string[] {
  if (sel.wholeTests.has(area)) return [`./${area}`];
  return [...sel.tests].filter((t) => t.startsWith(`${area}/`)).map((t) => `./${t}`);
}

function cargoTest(modules: Set<string>): string[] {
  const app = [...modules].filter((m) => m !== 'hubstore');
  // The app is built on hubstore, so a change in both runs everything.
  const all = modules.has('*') || (modules.has('hubstore') && app.length > 0);
  const only = app.length ? ['-p', 'agentview-desktop', '--', ...app] : ['-p', 'hubstore'];
  return ['./env.sh', 'cargo', 'test', ...(all ? [] : only)];
}

function checksFor(sel: Selection): Check[] {
  const checks: Check[] = [];
  const add = (name: string, area: string, dir: string, cmd: string[]) =>
    checks.push({ name, dir, cmd, why: [...(sel.why[area] ?? [])].join(', ') });

  const format = formatCommand(sel);
  if (format) add('format', 'format', '.', format);
  if (sel.why.lint) add('lint', 'lint', '.', ['bun', 'scripts/lint.ts']);
  for (const area of sel.types) add(`types ${area}`, 'types', area, ['bunx', '--bun', 'tsc', '--noEmit', '-p', '.']);

  const tests = ['server', 'shared', 'scripts'].flatMap((area) => testPaths(sel, area));
  if (tests.length) add('tests', 'tests', '.', ['bun', 'test', '--parallel', ...TEST_LIMIT, ...tests]);
  // The hub's tests run in its own folder, as in `bun run check`.
  const hub = testPaths(sel, 'assistant').map((t) => t.replace(/^\.\/assistant\/?/, './'));
  if (hub.length) add('tests assistant', 'tests', 'assistant', ['bun', 'test', ...TEST_LIMIT, ...hub]);

  if (sel.why.rust) {
    add('rust format', 'rust', 'desktop', ['./env.sh', 'cargo', 'fmt', '--check']);
    add('rust tests', 'rust', 'desktop', cargoTest(sel.modules));
  }
  if (sel.why.android) {
    const only = sel.packages.has('*') ? [] : [...sel.packages].flatMap((p) => ['--tests', p]);
    // Without `-q`, which hides the names of failing tests.
    add('android', 'android', 'android', ['./gradlew', '--console=plain', ':app:detekt', 'testDebugUnitTest', ...only]);
  }
  if (sel.why.menubar) add('menu bar', 'menubar', 'app/menubar', ['./check.sh']);
  return checks;
}

export function plan(changed: string[], repo: Repo): Check[] {
  const files = new Set(repo.files);
  const cache = new Map<string, string>();
  const read = (f: string) => {
    if (!cache.has(f)) cache.set(f, files.has(f) ? repo.read(f) : '');
    return cache.get(f) ?? '';
  };
  const ts = repo.files.filter(isTs);
  const rust = repo.files.filter((f) => /^desktop\/.*\.rs$/.test(f));
  const kotlinTests = repo.files.filter((f) => f.startsWith(KT_TEST) && f.endsWith('.kt'));
  const users = (among: string[], file: string) => {
    const names = mentions(file);
    return among.filter((f) => names.some((n) => read(f).includes(n)));
  };

  let importers: Map<string, string[]> | undefined;
  const importersOf = (file: string) => {
    if (!importers) {
      importers = new Map();
      for (const f of ts) for (const to of imports(f, read(f))) importers.set(to, [...(importers.get(to) ?? []), f]);
    }
    return importers.get(file) ?? [];
  };
  // Every test that reaches one of these files through imports.
  const testsOf = (start: string[]) => {
    const seen = new Set(start);
    for (const f of seen) for (const by of importersOf(f)) seen.add(by);
    return [...seen].filter((f) => isTest(f) && files.has(f));
  };

  const tests = new Set<string>();
  const wholeTests = new Set<string>();
  const types = new Set<string>();
  const modules = new Set<string>();
  const packages = new Set<string>();
  const why: Record<string, Set<string>> = {};
  const because = (area: string, file: string) => {
    why[area] ??= new Set();
    why[area].add(file);
  };

  const allTs = (file: string) => {
    for (const area of ['server', 'shared', 'scripts', 'assistant']) wholeTests.add(area);
    for (const area of ['server', 'shared', 'assistant']) types.add(area);
    for (const area of ['format', 'lint', 'types', 'tests']) because(area, file);
  };
  const wholeRust = (file: string) => {
    modules.add('*');
    because('rust', file);
  };
  const wholeAndroid = (file: string) => {
    packages.add('*');
    because('android', file);
  };
  const addTests = (found: string[], area: string, file: string) => {
    if (found.length) for (const t of found) tests.add(t);
    // A file that is gone has no tests of its own, and the type check finds what still imports it.
    else if (files.has(file)) wholeTests.add(area);
    because('tests', file);
  };
  const scans = (file: string) => {
    for (const t of SCANS_SOURCES) if (files.has(t)) tests.add(t);
    because('tests', file);
  };
  const rustModule = (f: string, file: string) => {
    because('rust', file);
    if (f.startsWith('desktop/hubstore/')) modules.add('hubstore');
    else if (!f.startsWith(RS_APP) || /^(main|lib)\.rs$/.test(f.slice(RS_APP.length))) modules.add('*');
    else modules.add(`${f.slice(RS_APP.length).split('/')[0].replace(/\.rs$/, '')}::`);
  };

  const fixture = (file: string) => {
    for (const f of users(rust, file)) rustModule(f, file);
    for (const f of users(kotlinTests, file)) {
      const pkg = path.posix.dirname(f).replace(KT_TEST, '').replaceAll('/', '.');
      for (const m of read(f).matchAll(/^(?:internal )?class (\w+)/gm)) packages.add(`${pkg}.${m[1]}`);
      because('android', file);
    }
    const found = users(ts.filter(isTest), file);
    // This test fails for a fixture that no suite reads.
    addTests([...found, ...SCANS_SOURCES.filter((t) => files.has(t))], 'shared', file);
  };
  const typescript = (file: string) => {
    const area = file.includes('/') ? file.split('/')[0] : 'shared';
    for (const a of ['format', 'lint']) because(a, file);
    addTests(testsOf([file]), area, file);
    // No type check covers scripts/.
    if (area === 'scripts') return;
    because('types', file);
    for (const a of area === 'shared' ? ['server', 'shared', 'assistant'] : [area]) types.add(a);
    scans(file);
    // The hub has a test over all its sources.
    const manifest = 'assistant/src/manifest.test.ts';
    if (area === 'assistant' && files.has(manifest)) tests.add(manifest);
  };
  const kotlin = (file: string) => {
    scans(file);
    because('android', file);
    // Gradle fails for a package without tests, so its nearest parent with tests runs.
    let dir = path.posix.dirname(file.replace(KT_MAIN, KT_TEST));
    while (dir.startsWith(KT_TEST) && !kotlinTests.some((t) => t.startsWith(`${dir}/`))) dir = path.posix.dirname(dir);
    packages.add(dir.startsWith(KT_TEST) ? `${dir.replace(KT_TEST, '').replaceAll('/', '.')}.*` : '*');
    for (const t of kotlinTests) if (read(t).includes('src/main/kotlin')) packages.add(kotlinName(t));
  };
  const typescriptData = (file: string) => {
    const by = users(ts, file);
    addTests(testsOf(by), file.split('/')[0], file);
  };

  // The first rule that matches a file decides.
  const rules: [(file: string) => boolean, (file: string) => void][] = [
    [(f) => TS_SETUP.test(f), allTs],
    [(f) => f === 'lint-baseline.json', (f) => because('lint', f)],
    [
      (f) => f.startsWith('docs/design/'),
      (f) => {
        because('rust', f);
        modules.add('design::');
      },
    ],
    [
      (f) => f === 'docs/design-system.md',
      (f) => {
        because('android', f);
        for (const t of users(kotlinTests, f)) packages.add(kotlinName(t));
      },
    ],
    [(f) => NO_CHECK.test(f), () => undefined],
    [(f) => f.startsWith('shared/fixtures/'), fixture],
    [isTs, typescript],
    [(f) => /^(server|shared|assistant|scripts)\//.test(f), typescriptData],
    [
      (f) => /^desktop\/.*\.rs$/.test(f),
      (f) => {
        scans(f);
        rustModule(f, f);
        if (f.startsWith(RS_APP)) modules.add('shell::wake');
      },
    ],
    [
      (f) => f.startsWith('desktop/'),
      (f) => {
        wholeRust(f);
        // A script the app embeds has its test here.
        const found = f.endsWith('.js') ? users(ts.filter(isTest), f) : [];
        if (found.length) addTests(found, 'scripts', f);
      },
    ],
    [(f) => f.endsWith('.kt') && (f.startsWith(KT_MAIN) || f.startsWith(KT_TEST)), kotlin],
    [(f) => f.startsWith('android/'), wholeAndroid],
    [(f) => f.startsWith('app/menubar/'), (f) => because('menubar', f)],
    [() => true, allTs],
  ];
  for (const file of changed) rules.find(([matches]) => matches(file))?.[1](file);

  return checksFor({ files, tests, wholeTests, types, modules, packages, why });
}
