import { expect, it } from 'bun:test';
import type { ChatEvent } from '../../../shared/protocol.js';
import { toolUseEvent, wroteAt } from './steps.js';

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
