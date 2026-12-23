import { readOnlyStep, shellWords } from './codex/approvals.js';

// More commands that write nothing in the folder they run in, for a chat's worktree: a wrong no only makes the worktree
// early, a wrong yes lets a write into the shared checkout.
const READS = new Set(
  'cd echo printf date which type file stat du df jq cut tr basename dirname realpath readlink diff cmp test [ true whoami hostname uname ps lsof sw_vers'.split(
    ' ',
  ),
);
const GIT_READS = new Set(
  'status diff log show rev-parse ls-files ls-tree blame grep describe merge-base rev-list cat-file shortlog cherry name-rev for-each-ref'.split(
    ' ',
  ),
);
const GH_READS = new Set(['view', 'list', 'status', 'diff', 'checks']);
const GIT_LISTS: Record<string, RegExp> = {
  branch: /^(-a|-r|-v|-vv|--list|--all|--remotes|--show-current|--merged|--no-merged)$/,
  remote: /^(-v|--verbose|show|get-url|origin|upstream)$/,
  worktree: /^(list|--porcelain)$/,
  stash: /^(list|show|-p|stash@\{\d+\})$/,
};

function readsStep(words: string[]): boolean {
  const [cmd, ...args] = words;
  if (READS.has(cmd)) return true;
  if (cmd === 'sort') return !args.some((a) => /^(-o|--output)/.test(a));
  if (cmd === 'uniq') return args.filter((a) => !a.startsWith('-')).length < 2;
  if (cmd === 'gh') return GH_READS.has(args[1]) && !args.includes('--web');
  if (cmd !== 'git') return readOnlyStep(words);
  while (args[0] === '-C') args.splice(0, 2);
  while (args[0] === '--no-pager') args.shift();
  const [sub, ...rest] = args;
  if (rest.some((a) => a.startsWith('--output') || a.startsWith('--ext-diff') || a === '-o')) return false;
  if (GIT_READS.has(sub)) return true;
  if (sub === 'stash' && !rest.length) return false;
  return Object.hasOwn(GIT_LISTS, sub) && rest.every((a) => GIT_LISTS[sub].test(a));
}

// `;` and new lines outside quotes, as the `&&` that shellWords knows.
const joined = (s: string) =>
  s.replace(/'[^']*'|"(?:\\.|[^"\\])*"|;|\n/g, (m) => (m === ';' || m === '\n' ? ' && ' : m));

export function readsOnly(command: string) {
  const plain = command.replace(/\s(?:2>\s*\/dev\/null|2>&1|>\s*\/dev\/null)(?=\s|[;|&]|$)/g, ' ');
  const words = shellWords(joined(plain.trim()));
  if (!words?.length) return false;
  const steps: string[][] = [[]];
  for (const w of words) {
    if (typeof w === 'string') steps[steps.length - 1].push(w);
    else steps.push([]);
  }
  return steps.filter((s) => s.length).every(readsStep);
}
