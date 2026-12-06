import { describe, expect, it } from 'bun:test';
import type { Turn } from '../../chat/transcript/turns';
import { briefHasChanges, briefState, briefTitle, doneStepsOf, lastReplyOf } from './briefLogic';

const turn = (over: Partial<Turn> = {}): Turn => ({
  id: 't',
  prompt: '',
  phase: false,
  files: [],
  commands: [],
  notes: [],
  ...over,
});
const reply = (text: string) => ({ id: text, text, streaming: false, at: 1 });

describe('briefLogic', () => {
  it('finds the newest reply, skipping turns without one', () => {
    expect(lastReplyOf([])).toBeUndefined();
    expect(lastReplyOf([turn({ reply: reply('a') }), turn({ reply: reply('b') }), turn()])?.text).toBe('b');
  });

  it('keeps only set_status done notes of the last turn', () => {
    const notes = [
      { id: 'e1:done', text: 'one', kind: 'done' as const },
      { id: 'e1:note', text: 'risk', kind: 'important' as const },
      { id: 'sys', text: 'compacted', kind: 'done' as const },
    ];
    expect(doneStepsOf([turn({ notes }), turn()])).toEqual([]);
    expect(doneStepsOf([turn(), turn({ notes })]).map((n) => n.text)).toEqual(['one']);
    expect(doneStepsOf([])).toEqual([]);
  });

  it('orders waiting over stopping over running', () => {
    expect(briefState(true, true, true)).toBe('waiting');
    expect(briefState(false, true, true)).toBe('stopping');
    expect(briefState(false, false, true)).toBe('running');
    expect(briefState(false, false, false)).toBe('idle');
  });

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
