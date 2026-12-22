// Makes the demo folder of a sandbox (`sandbox.sh --large`) a repository too large to draw at once: 3,000 changed
// files, a folder with 5,000 files and a changed file of 50,000 lines.
//   bun scripts/audit/seed-repo.ts <sandbox>/workspace/demo
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? '');
if (!root.endsWith('/workspace/demo') || !existsSync(path.join(root, '../../sandbox.env')))
  throw new Error('usage: seed-repo.ts <sandbox>/workspace/demo, a folder made by sandbox.sh');

function write(rel: string, text: string) {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}
function git(...args: string[]) {
  const who = ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', '-c', 'commit.gpgsign=false'];
  const got = Bun.spawnSync(['git', '-C', root, ...who, ...args], { stderr: 'pipe' });
  if (!got.success) throw new Error(`git ${args[0]}: ${got.stderr}`);
}
const lines = (n: number, line: (i: number) => string) =>
  `${Array.from({ length: n }, (_, i) => line(i)).join('\n')}\n`;
const changed = (v: number) => {
  for (let i = 0; i < 3000; i++)
    write(
      `src/area-${i % 40}/module-${i}.ts`,
      lines(20, (n) => `export const value${n} = ${n === 9 ? v : n};`),
    );
  // Every 100th line differs, so the diff has 500 changes.
  write(
    'src/big.ts',
    lines(
      50_000,
      (n) => `export const row${n} = { id: ${n}, store: 'store-${n % 97}', total: ${n % 100 ? n : n + v} };`,
    ),
  );
};

changed(0);
for (let i = 0; i < 5000; i++) write(`many/file-${String(i).padStart(4, '0')}.ts`, `export const file = ${i};\n`);
git('init', '-q', '-b', 'main');
git('add', '-A');
git('commit', '-q', '-m', 'Add the generated files');
changed(1);
