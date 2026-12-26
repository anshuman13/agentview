import { expect, it } from 'bun:test';
import path from 'node:path';
import { readJsonSync } from '../../../shared/node/json.js';
import { toolWords } from '../../../shared/chat/toolWords.js';
import type { ChatEvent } from '../../../shared/protocol.js';
import { toolUseEvent, wroteAt } from './steps.js';
import { TOOLS, toolsFor } from './tools/index.js';

type Words = { connectors: { tool: string; did: string; doing: string }[] };
const { connectors } = readJsonSync<Words>(path.join(import.meta.dir, '../../../shared/fixtures/work-words.json'), {
  connectors: [],
});

it('says what the tool of a connector did in plain words', () => {
  expect(connectors.length).toBeGreaterThan(0);
  for (const { tool, did, doing } of connectors) {
    expect(toolUseEvent('t', tool, {}, 1)).toMatchObject({ name: tool, summary: did, doing });
    expect(did + doing).not.toContain('_');
  }
  expect(toolUseEvent('t', 'Read', { file_path: 'a_b.ts' }, 1)).not.toHaveProperty('doing');
});

it("has words for each of Mekk's own tools", () => {
  const kinds = ['task', 'review', 'recap', 'look'] as Parameters<typeof toolsFor>[0][];
  const all = [...TOOLS, ...toolsFor(true, true), ...kinds.flatMap((k) => toolsFor(k, true))];
  for (const { name } of all) expect(toolWords(`mcp__agentview__${name}`)?.did, name).not.toStartWith('Used ');
});

const use = (id: string, name: string, file: string, at: number) => toolUseEvent(id, name, { file_path: file }, at);
const end = (id: string, at: number, isError = false): ChatEvent => ({
  id: `r${id}`,
  kind: 'tool_result',
  toolUseId: id,
  text: '',
  isError,
  at,
});
const at = (events: ChatEvent[], mtime: number) => wroteAt(events, '/shop', '/shop/src/a.ts', mtime);

it('names the write of a file only for the time it was made', () => {
  const events = [use('1', 'Edit', '/shop/src/a.ts', 10_000), end('1', 12_000)];
  expect(at(events, 11_500)).toBe(10_000);
  // Another program wrote after it, or before it.
  expect(at(events, 60_000)).toBeUndefined();
  expect(at(events, 5_000)).toBeUndefined();
});

it('leaves out a write that failed, another file and a read, and takes a name from the folder', () => {
  expect(at([use('1', 'Write', '/shop/src/a.ts', 10_000), end('1', 12_000, true)], 11_000)).toBeUndefined();
  expect(at([use('1', 'Edit', '/shop/src/b.ts', 10_000)], 11_000)).toBeUndefined();
  expect(at([use('1', 'Read', '/shop/src/a.ts', 10_000)], 11_000)).toBeUndefined();
  expect(at([use('1', 'Edit', 'src/a.ts', 10_000)], 11_000)).toBe(10_000);
});
