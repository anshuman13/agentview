// The lines of a check's log that say what failed, for scripts/verify.ts.
const FAILURE = [
  /^\(fail\) /, // bun test
  /^error: /, // bun test, cargo
  /^\s*(Expected|Received)\b.*:/, // bun test
  /^\s+at .*\.test\.ts:\d+/, // bun test
  /error TS\d+:/, // tsc
  /^\S+ (format|lint\S*) ━/, // biome
  /^\S+\.ts: \S+ \d+ -> \d+$|^ {2}line \d+: |lint findings above|entries can shrink/, // scripts/lint.ts
  /^error(\[E\d+\])?: |^\s+--> /, // rustc
  /^Diff in /, // cargo fmt
  /^test .* \.\.\. FAILED$|^thread '.*' .*panicked at |^\s+(left|right): /, // cargo test
  /^\S+ > .* FAILED$|^\s+\S*(Error|Exception)\b.* at \S+\.kt:\d+/, // gradle tests
  /^e: |\.kts?:\d+:\d+: /, // kotlinc, detekt
];
const MAX = 30;

const ansi = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

export function failingLines(log: string): string[] {
  const lines = log
    .replace(ansi, '')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter(Boolean);
  const found = [
    ...new Set(lines.filter((l, i) => FAILURE.some((r) => r.test(l)) || /panicked at /.test(lines[i - 1] ?? ''))),
  ];
  if (!found.length) return lines.slice(-15);
  return found.length > MAX ? [...found.slice(0, MAX), `... and ${found.length - MAX} more lines`] : found;
}
