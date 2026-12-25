import { afterAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clipResult, wholeOutput } from '../../steps.js';
import { shownResult } from './output.js';
import { savedOutput } from './savedChat.js';

const root = mkdtempSync(path.join(os.tmpdir(), 'mekk-output-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const lines = Array.from({ length: 2000 }, (_, i) => `test ${i} pass`).join('\n');
const long = `${lines}\n113 pass, 0 fail`;
const folder = path.join(root, '-code', 's1');
const kept = (file: string) =>
  `<persisted-output>\nOutput too large (31.5KB). Full output saved to: ${file}\n\nPreview (first 2KB):\ntest 0 pass\ntest 1 pass\n...\n</persisted-output>`;
const line = (id: string, content: unknown) =>
  JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });

mkdirSync(path.join(folder, 'tool-results'), { recursive: true });
mkdirSync(path.join(folder, 'subagents', 'workflows', 'wf_1'), { recursive: true });
writeFileSync(path.join(folder, 'tool-results', 'big.txt'), long);
writeFileSync(path.join(root, 'secret.txt'), 'not an output');
writeFileSync(
  `${folder}.jsonl`,
  [
    line('long', [{ type: 'text', text: long }]),
    line('kept', kept(path.join(folder, 'tool-results', 'big.txt'))),
    line('deleted', kept(path.join(folder, 'tool-results', 'gone.txt'))),
    line('elsewhere', kept(path.join(root, 'secret.txt'))),
    line('climbs', kept(`${folder}/tool-results/../../../secret.txt`)),
    '{"torn": "long tool_result',
  ].join('\n'),
);
writeFileSync(path.join(folder, 'subagents', 'agent-a.jsonl'), line('of-agent', long));
writeFileSync(path.join(folder, 'subagents', 'workflows', 'wf_1', 'agent-b.jsonl'), line('of-workflow', long));

const output = (id: string, chat = 's1') => savedOutput(chat, id, [root]);

describe('the output of a step', () => {
  it('says so only when it was cut', () => {
    expect(clipResult('x'.repeat(4000))).toEqual({ text: 'x'.repeat(4000) });
    expect(clipResult('x'.repeat(4001))).toEqual({ text: 'x'.repeat(4000), cut: true });
    expect(shownResult('18 pass')).toEqual({ text: '18 pass' });
    expect(shownResult(kept('/a/b.txt'))).toEqual({ text: 'test 0 pass\ntest 1 pass', cut: true });
  });

  it('gives the last line of a long one, also of an agent and of one kept in its own file', async () => {
    for (const id of ['long', 'kept', 'of-agent', 'of-workflow'])
      expect(await output(id)).toEndWith('\n113 pass, 0 fail');
  });

  it('answers null when the rest is gone, and reads no file outside the chats', async () => {
    for (const id of ['deleted', 'elsewhere', 'climbs', 'never-was']) expect(await output(id)).toBeNull();
    expect(await output('long', 'no-chat')).toBeNull();
  });

  it('keeps both ends of one too long to draw', () => {
    const text = wholeOutput(`first${'x'.repeat(100)}last`, 20);
    expect(text).toStartWith('first');
    expect(text).toEndWith('last');
    expect(text).toContain('89 characters left out');
  });
});
