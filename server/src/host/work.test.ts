import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';
import type { ChatEvent } from '../../../shared/protocol.js';
import type { AgentSession } from '../session/session.js';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const [FIRST, NOW, SIDE, GONE] = [1, 2, 3, 4].map(id);
let home: string;
let work: typeof import('./work.js');

const line = (session: string, n: number, message: object) =>
  JSON.stringify({
    type: (message as { role: string }).role,
    uuid: `${session}-${n}`,
    parentUuid: n > 1 ? `${session}-${n - 1}` : null,
    sessionId: session,
    cwd: '/shop',
    timestamp: new Date(1000 * n).toISOString(),
    message,
  });
const said = (session: string, text: string) => [
  line(session, 1, { role: 'user', content: text }),
  line(session, 2, {
    role: 'assistant',
    content: [{ type: 'tool_use', id: `${session}-c`, name: 'Bash', input: { command: 'bun test' } }],
  }),
  line(session, 3, {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: `${session}-c`, content: '18 pass' }],
  }),
  line(session, 4, { role: 'assistant', content: [{ type: 'text', text: 'Done' }] }),
];

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'work-'));
  stubEnv('HOME', home);
  stubEnv('CLAUDE_CONFIG_DIR', path.join(home, '.claude'));
  const project = path.join(home, '.claude', 'projects', '-shop');
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(path.join(home, '.mekk'));
  for (const [s, text] of [
    [FIRST, 'Move the price rules'],
    [NOW, 'Go on'],
    [SIDE, 'Check the winter prices'],
  ])
    fs.writeFileSync(path.join(project, `${s}.jsonl`), said(s, text).join('\n'));
  fs.writeFileSync(
    path.join(home, '.mekk', 'subchats.json'),
    JSON.stringify({ [NOW]: { parent: FIRST, via: 'clear', at: 5 } }),
  );
  const side = { parent: FIRST, kind: 'side', at: 7 };
  fs.writeFileSync(path.join(home, '.mekk', 'spawned.json'), JSON.stringify({ [SIDE]: side, [GONE]: side }));
  work = await import('./work.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

// A chat as it is after a restart: only the newest events of its transcript, and nothing that runs.
const chat = (events: ChatEvent[]) =>
  ({ state: { events, session: { sessionId: NOW, running: false } } }) as unknown as AgentSession;
const trimmed: ChatEvent[] = [{ id: 'note', kind: 'system', text: '4 older events are not shown', at: 9 }];

it('has the older commands, the side chats and the earlier parts of a chat after a restart', async () => {
  const rows = await work.allWork(chat(trimmed));
  expect(rows.map((r) => [r.kind, r.id, r.title, r.state])).toEqual([
    ['command', `${NOW}-c`, 'bun test', 'done'],
    ['side', SIDE, 'Check the winter prices', 'done'],
    ['earlier', FIRST, 'Move the price rules', 'done'],
  ]);
});

it('opens an older command and an earlier part from their transcripts, and says when a row is gone', async () => {
  expect(await work.workPage(chat(trimmed), `${NOW}-c`)).toMatchObject({ command: 'bun test', text: '18 pass' });
  const part = await work.workPage(chat(trimmed), FIRST);
  expect(part?.events?.[0]).toMatchObject({ kind: 'user', text: 'Move the price rules' });
  expect(await work.workPage(chat(trimmed), `${FIRST}-c`)).toMatchObject({ command: 'bun test', text: '18 pass' });
  expect(await work.workPage(chat(trimmed), 'nothing')).toBeNull();
});
