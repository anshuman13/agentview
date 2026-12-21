import { describe, expect, it } from 'bun:test';
import type { Turn } from '../../chat/transcript/turns';
import { briefHasChanges, briefTitle } from './briefLogic';

const turn = (over: Partial<Turn> = {}): Turn => ({
  id: 't',
  prompt: '',
  phase: false,
  files: [],
  commands: [],
  notes: [],
  ...over,
});

describe('briefLogic', () => {
  it('titles from the chat, else the first prompt, else New chat', () => {
    expect(briefTitle('Named', [turn({ prompt: 'hello' })])).toBe('Named');
    expect(briefTitle(undefined, [turn({ prompt: 'hello\nmore' })])).toBe('hello');
    expect(briefTitle('', [])).toBe('New chat');
  });

  it('has changes from the working tree or any turn with files', () => {
    expect(briefHasChanges(true, [])).toBe(true);
    expect(briefHasChanges(false, [turn()])).toBe(false);
    expect(briefHasChanges(false, [turn({ files: [{ path: 'a', add: 1, del: 0 }] })])).toBe(true);
  });
});
