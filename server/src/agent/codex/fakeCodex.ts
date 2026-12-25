import fs from 'node:fs';
import path from 'node:path';
import { stubEnv } from '../../../../testing.js';

// For tests: a codex whose app-server keeps its threads as files under home, as the real one does, and can list, archive
// and delete them. Its answer is an error while `home/codex-broken` exists.
export function fakeCodex(home: string, threads: string[], { cwd, at }: { cwd: string; at: number }) {
  const dir = path.join(home, '.codex', 'sessions', '2026', '03', '02');
  const file = (id: string) => path.join(dir, `rollout-2026-03-02T10-00-00-${id}.jsonl`);
  fs.mkdirSync(dir, { recursive: true });
  for (const id of threads)
    fs.writeFileSync(file(id), `${JSON.stringify({ type: 'session_meta', payload: { id, cwd } })}\n`);
  const bin = path.join(home, 'codex');
  fs.writeFileSync(
    bin,
    `#!${process.execPath}
const fs = require('node:fs');
const dir = ${JSON.stringify(dir)};
const broken = ${JSON.stringify(path.join(home, 'codex-broken'))};
const file = (id) => dir + '/rollout-2026-03-02T10-00-00-' + id + '.jsonl';
const ids = () => fs.readdirSync(dir).map((f) => f.slice(-42, -6));
const answers = {
  initialize: () => ({}),
  'thread/list': () => ({
    data: ids().map((id) => ({ id, cwd: ${JSON.stringify(cwd)}, path: file(id), preview: 'From Codex', name: null, updatedAt: ${at / 1000}, turns: [] })),
  }),
  'thread/archive': ({ threadId }) => (fs.rmSync(file(threadId)), {}),
  'thread/delete': ({ threadId }) => (fs.rmSync(file(threadId)), {}),
};
let held = '';
process.stdin.on('data', (d) => {
  const lines = (held + d).split('\\n');
  held = lines.pop();
  for (const line of lines) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    let answer;
    try {
      if (fs.existsSync(broken)) throw new Error('codex is busy');
      answer = { id, result: answers[method](params) };
    } catch (err) {
      answer = { id, error: { message: err.message } };
    }
    process.stdout.write(JSON.stringify(answer) + '\\n');
  }
});
process.stdin.on('end', () => process.exit(0));
`,
    { mode: 0o755 },
  );
  stubEnv('AGENTVIEW_CODEX', bin);
  return file;
}
