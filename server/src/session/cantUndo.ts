import type { CantUndo } from '../../../shared/protocol.js';
import { joinWords, readShell, type Text, textOf, type Word } from './shellSteps.js';

// What can't be undone, decided from the command alone: deleting files, overwriting or deleting a branch on the server
// and deleting data. Its examples are in `shared/fixtures/cant-undo.json`; a program to add goes there first.
const DOES = {
  files: 'deletes files',
  branch: 'overwrites a branch on the server',
  noBranch: 'deletes a branch on the server',
  data: 'deletes data',
};
type Does = keyof typeof DOES;
type Found = { does: Does; from: number; to: number };

const DEPTH = 12;
const KEYWORDS = new Set('then do else elif if while until ! { } coproc'.split(' '));
const DELETES = new Set('rm unlink shred srm rimraf del-cli'.split(' '));
const SHELLS = new Set('sh bash zsh dash ksh fish'.split(' '));
const PRINTS = new Set(['echo', 'printf']);
const CODE = /^(python[\d.]*|node|bun|deno|ruby|perl|php)$/;
const SQL_CLIENT =
  /^(psql|mysql|mariadb|sqlite3?|duckdb|sqlcmd|clickhouse(-client)?|cockroach|snowsql|bq|turso|wrangler)$/;
const MONGO = /^mongo(sh)?$/;

const CODE_DELETES = new RegExp(
  [
    String.raw`\b(shutil\.rmtree|os\.(remove|unlink|rmdir|removedirs)|(fs\.)?(rm|unlink|rmdir)Sync)\s*\([^\n;]*`,
    String.raw`\b(fs(\.promises|p)?\.(rm|unlink|rmdir)|File\.(delete|unlink)|Deno\.remove(Sync)?)\s*\([^\n;]*`,
    String.raw`\bFileUtils\.(rm|remove)\w*[ (][^\n;]*|\bunlink\s*[("'$][^\n;]*|(?<=[\w)\]])\.unlink\([^\n;]*`,
    // A shell command inside the code.
    String.raw`(?<=['"\`])(sudo )?rm\s[^'"\`\n]+|['"]rm['"]\s*,[^\n;)]*`,
  ].join('|'),
  'g',
);
const SQL_DELETES =
  /\b(drop\s+(table|database|schema|keyspace)\b|truncate\s+(table\s+)?["`[\w]|delete\s+from\b)[^;]*|\balter\s+table\s[^;]{0,500}?\bdrop\s[^;]*/gi;
const MONGO_DELETES = /\bdb(\.[^;\n]{0,500}?)?\.(drop|dropDatabase|deleteMany|deleteOne|remove)\([^;\n]*/g;

// Programs that start the one after them: the options that take a value, and how many words stand before it.
const STARTS: Record<string, { valued?: RegExp; skip?: number }> = {
  sudo: { valued: /^-[ughpCTUrt]$/ },
  doas: { valued: /^-[uC]$/ },
  env: { valued: /^-[uC]$/ },
  nice: { valued: /^-n$/ },
  ionice: { valued: /^-[cnp]$/ },
  timeout: { valued: /^-[sk]$/, skip: 1 },
  gtimeout: { valued: /^-[sk]$/, skip: 1 },
  flock: { valued: /^-[wE]$/, skip: 1 },
  stdbuf: { valued: /^-[ioe]$/ },
  xargs: { valued: /^-[nPILsdEaJRS]$/ },
  parallel: { valued: /^-[jnNI]$/ },
  time: {},
  nohup: {},
  setsid: {},
  exec: { valued: /^-a$/ },
  builtin: {},
  command: {},
  caffeinate: { valued: /^-[tw]$/ },
  npx: { valued: /^(-p|--package)$/ },
  bunx: { valued: /^(-p|--package)$/ },
};
// The same for `docker exec app rm x` and the like, where a word comes first.
const RUNS: [program: RegExp, sub: RegExp, skip: number][] = [
  [/^(docker|podman|nerdctl)$/, /^(container )?(exec|run)$/, 1],
  [/^(docker|podman)$/, /^compose (exec|run)$/, 1],
  [/^docker-compose$/, /^(exec|run)$/, 1],
  [/^(pnpm|yarn|npm)$/, /^(dlx|exec)$/, 0],
  [/^(uv|poetry|pipenv)$/, /^run$/, 0],
  [/^bundle$/, /^exec$/, 0],
  [/^bun$/, /^x$/, 0],
];
const GLOBAL_VALUED = /^(-[fHcp]|--(file|host|context|project-name|profile|env-file))$/;
const RUN_VALUED =
  /^(-[euwvpl]|--(env|env-file|user|workdir|volume|publish|name|network|entrypoint|platform|mount|label|package|with))$/;
const SSH_VALUED = /^-[BbcDEeFIiJLlmOopQRSWw]$/;

// Programs whose arguments alone tell, joined by spaces.
const TOOLS: [program: RegExp, args: RegExp, does: Does][] = [
  [/^aws$/, /^(.* )?s3 (rm|rb) |^(.* )?s3 sync .*--delete\b|^(.* )?s3api delete-(object|bucket)/, 'files'],
  [/^gsutil$/, /^(-\S+ )*(rm|rb) /, 'files'],
  [/^gcloud$/, /^storage (.* )?rm /, 'files'],
  [/^aws$/, /^(.* )?(dynamodb|rds|redshift) delete-/, 'data'],
  [/^gh$/, /^repo delete\b/, 'data'],
  [/^dropdb$/, /./, 'data'],
  [/^mysqladmin$/, /(^| )drop /, 'data'],
  [/^redis-cli$/, /(^| )flush(all|db)\b/i, 'data'],
  [/^(docker|podman)$/, /^volume (rm|remove|prune)\b|^system prune .*--volumes\b/, 'data'],
  [/^(docker|podman)$/, /^compose (.* )?down (.* )?(-v|--volumes)( |$)/, 'data'],
  [/^docker-compose$/, /^(.* )?down (.* )?(-v|--volumes)( |$)/, 'data'],
  [/^kubectl$/, /^(.* )?delete (-\S+ )*(ns|namespaces?|pvc?|persistentvolume(claim)?s?)[ /]/, 'data'],
  [/^(terraform|tofu)$/, /^(-\S+ )*(destroy\b|apply .*-destroy\b)/, 'data'],
  [/^prisma$/, /^migrate reset\b|^db push .*--(force-reset|accept-data-loss)\b/, 'data'],
  [/^(rails|rake)$/, /(^| )db:(drop|reset|purge)\b|(^| )db:migrate:reset\b/, 'data'],
  [/^supabase$/, /^db reset\b/, 'data'],
  [/^mkfs(\.\w+)?$/, /./, 'data'],
  [/^diskutil$/, /^(erase\w*|apfs delete\w*)\b/i, 'data'],
  [/^dd$/, /(^| )of=\/dev\/(?!null)/, 'data'],
];

const nameOf = (w: Word) => w.text.slice(w.text.lastIndexOf('/') + 1);
const short = (args: string[], letter: string) => args.some((a) => new RegExp(`^-[a-zA-Z]*${letter}`).test(a));
const has = (args: string[], ...names: string[]) => args.some((a) => names.includes(a.split('=')[0]));
const whole = (does: Does, words: Word[]): Found[] => [{ does, from: words[0].start, to: words[words.length - 1].end }];

function past(words: Word[], valued?: RegExp, skip = 0) {
  let i = 0;
  while (i < words.length && /^-./.test(words[i].text)) {
    if (words[i].text === '--') {
      i++;
      break;
    }
    i += valued?.test(words[i].text) ? 2 : 1;
  }
  return words.slice(i + skip);
}

function matches(does: Does, rule: RegExp, texts: Text[]): Found[] {
  return texts.flatMap((t) =>
    [...t.text.matchAll(rule)].map((m) => {
      const end = m.index + m[0].trimEnd().length;
      return { does, from: t.at[m.index], to: t.at[end - 1] + 1 };
    }),
  );
}

function push(args: string[]): Does | null {
  if (short(args, 'n') || has(args, '--dry-run')) return null;
  const refs = args.filter((a) => !a.startsWith('-')).slice(1);
  if (short(args, 'f') || has(args, '--force', '--force-with-lease', '--mirror')) return 'branch';
  if (refs.some((a) => a.startsWith('+'))) return 'branch';
  if (short(args, 'd') || has(args, '--delete', '--prune') || refs.some((a) => /^:./.test(a))) return 'noBranch';
  return null;
}

function git(words: Word[]): Found[] {
  const [sub, ...rest] = past(words.slice(1), /^-[Cc]$|^--(git-dir|work-tree|namespace)$/);
  const args = rest.map((w) => w.text);
  const forced = short(args, 'f') || has(args, '--force');
  const dry = short(args, 'n') || has(args, '--dry-run');
  switch (sub?.text) {
    case 'push': {
      const does = push(args);
      return does ? whole(does, words) : [];
    }
    case 'clean':
      return forced && !dry ? whole('files', words) : [];
    case 'rm':
      return forced && !dry && !has(args, '--cached') ? whole('files', words) : [];
    case 'worktree':
      return args[0] === 'remove' && forced ? whole('files', words) : [];
  }
  return [];
}

function find(words: Word[], input: Text[], depth: number): Found[] {
  if (words.some((w) => w.text === '-delete')) return whole('files', words);
  return words.flatMap((w, i) => {
    if (!/^(-(exec|ok)(dir)?|-[xX]|--exec(-batch)?)$/.test(w.text)) return [];
    const rest = words.slice(i + 1);
    const end = rest.findIndex((x) => x.text === ';' || x.text === '+');
    return inWords(end < 0 ? rest : rest.slice(0, end), input, depth + 1, true);
  });
}

function shell(words: Word[], input: Text[], depth: number): Found[] {
  const c = words.findIndex((w, i) => i > 0 && /^-[a-zA-Z]*c$/.test(w.text));
  if (c > 0) {
    const [code] = past(words.slice(c + 1));
    return code ? inText(code, depth + 1, input) : [];
  }
  const file = past(words.slice(1), /^-[oO]$/)[0];
  const reads =
    !file ||
    file.text === '-' ||
    short(
      words.slice(1).map((w) => w.text),
      's',
    );
  return reads ? input.flatMap((t) => inText(t, depth + 1)) : [];
}

function ssh(words: Word[], input: Text[], depth: number): Found[] {
  const [, ...command] = past(words.slice(1), SSH_VALUED);
  return command.length ? inText(joinWords(command), depth + 1, input) : input.flatMap((t) => inText(t, depth + 1));
}

function rsync(words: Word[]): Found[] {
  const args = words.slice(1).map((w) => w.text);
  const deletes = args.some((a) => /^--(del|delete(-\w+)*|remove-source-files)$/.test(a));
  return deletes && !short(args, 'n') && !has(args, '--dry-run') ? whole('files', words) : [];
}

// The words a program like `sudo` or `docker exec` starts, null when it is not one.
function started(name: string, words: Word[]): Word[] | null {
  if (Object.hasOwn(STARTS, name)) {
    const { valued, skip } = STARTS[name];
    // `command -v rm` only says where it is.
    if (name === 'command' && /^-[vV]$/.test(words[1]?.text ?? '')) return [];
    return past(words.slice(1), valued, skip);
  }
  if (name === 'kubectl') {
    const at = words.findIndex((w) => w.text === '--');
    return at > 0 && words.some((w) => w.text === 'exec') ? words.slice(at + 1) : null;
  }
  return startedIn(name, words);
}

function startedIn(name: string, words: Word[]): Word[] | null {
  for (const [program, sub, skip] of RUNS) {
    if (!program.test(name)) continue;
    let rest = past(words.slice(1), GLOBAL_VALUED);
    let said = '';
    for (let n = 0; n < 2 && rest.length; n++) {
      said = `${said} ${rest[0].text}`;
      if (sub.test(said.trim())) return past(rest.slice(1), RUN_VALUED, skip);
      rest = past(rest.slice(1), GLOBAL_VALUED);
    }
  }
  return null;
}

function removes(words: Word[], listed: boolean): Found[] {
  const args = words.slice(1).map((w) => w.text);
  return (args.length || listed) && !has(args, '--help', '--version') ? whole('files', words) : [];
}

// Programs that run what they are given as text: in an argument, a heredoc or through a pipe.
function runsText(name: string, words: Word[], input: Text[], depth: number): Found[] | null {
  const said = [...words.slice(1), ...input];
  if (SHELLS.has(name) || name === 'su') return shell(words, input, depth);
  if (name === 'ssh') return ssh(words, input, depth);
  if (name === 'eval') return inText(joinWords(words.slice(1)), depth + 1, input);
  if (name === 'watch') return inText(joinWords(past(words.slice(1), /^-n$/)), depth + 1);
  if (name === 'trap') return words[1] ? inText(words[1], depth + 1) : [];
  if (CODE.test(name)) return matches('files', CODE_DELETES, said);
  if (SQL_CLIENT.test(name)) return matches('data', SQL_DELETES, said);
  if (MONGO.test(name)) return matches('data', MONGO_DELETES, said);
  return null;
}

function inWords(all: Word[], input: Text[], depth: number, listed = false): Found[] {
  const from = all.findIndex((w) => !KEYWORDS.has(w.text) && !/^\w+\+?=/.test(w.text));
  if (from < 0 || depth > DEPTH) return [];
  const words = all.slice(from);
  const name = nameOf(words[0]);
  if (DELETES.has(name)) return removes(words, listed);
  if (name === 'git') return git(words);
  if (name === 'find' || name === 'fd') return find(words, input, depth);
  if (name === 'rsync') return rsync(words);
  const next = started(name, words);
  if (next) return inWords(next, input, depth + 1, listed || name === 'xargs' || name === 'parallel');
  const text = runsText(name, words, input, depth);
  if (text) return text;
  const args = words.slice(1).map((w) => w.text);
  const tool = TOOLS.find(([program, rule]) => program.test(name) && rule.test(`${args.join(' ')} `));
  return tool ? whole(tool[2], words) : [];
}

// Each step also reads its own heredoc and what the steps before it in the pipe print.
function inText(src: Text, depth: number, input: Text[] = []): Found[] {
  if (depth > DEPTH) return [];
  const { steps, inner } = readShell(src);
  const found: Found[] = [];
  let printed: Text[] = [];
  for (const [i, s] of steps.entries()) {
    if (s.pipe !== steps[i - 1]?.pipe) printed = [];
    found.push(...inWords(s.words, [...s.input, ...printed, ...input], depth));
    if (PRINTS.has(nameOf(s.words[0]))) printed.push(joinWords(s.words.slice(1)));
    printed.push(...s.input);
  }
  return [...found, ...inner.flatMap((t) => inText(t, depth + 1))];
}

// In the order of the command, without a part that lies in another.
function inOrder(found: Found[]) {
  const out: Found[] = [];
  for (const f of found.sort((a, b) => a.from - b.from || b.to - a.to)) {
    const last = out.at(-1);
    if (!last || f.from >= last.to) out.push(f);
  }
  return out;
}

export function cantUndo(command: string): CantUndo | undefined {
  const found = inOrder(inText(textOf(command), 0));
  if (!found.length) return;
  const does = [...new Set(found.map((f) => DOES[f.does]))];
  const last = does.pop();
  return {
    parts: found.map((f) => ({ at: f.from, text: command.slice(f.from, f.to) })),
    says: `This ${does.length ? `${does.join(', ')} and ` : ''}${last}. It can't be undone.`,
  };
}
