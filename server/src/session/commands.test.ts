import { describe, expect, it } from 'bun:test';
import { parseSubtask, withSessionCommands } from './commands.js';

describe('/subtask', () => {
  it('is hidden where the chat cannot fork', () => {
    expect(withSessionCommands([], false).some((c) => c.name === 'subtask')).toBe(false);
    expect(withSessionCommands([], true).some((c) => c.name === 'subtask')).toBe(true);
  });

  it('parses the task', () => {
    expect(parseSubtask('/subtask fix the  tests\nnow')).toBe('fix the  tests\nnow');
    expect(parseSubtask(' /subtask ')).toBe('');
    expect(parseSubtask('/subtasks x')).toBeNull();
    expect(parseSubtask('do /subtask x')).toBeNull();
  });
});
