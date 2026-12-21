import { describe, expect, it } from 'bun:test';
import { taskBrief } from '../../../../../shared/build/build';
import { parseBrief, specTasks, subChatTitle } from './subChatsLogic';

const SPEC = '.claude/specs/x.md';
const MD =
  'Goal: x\n\n## Requirements\n\n- [ ] not a task\n\n## Tasks\n\n- [x] Add the store\n- [~] Wire it up (blocked)\n- [ ] Write docs\n\n## After\n- [ ] no';

describe('subChatTitle', () => {
  it('reads the task number from a build brief', () => {
    expect(parseBrief(taskBrief(SPEC, 2, 3, true))).toEqual({ n: 2, of: 3, spec: SPEC });
    expect(subChatTitle(taskBrief(SPEC, 1, 3, false), specTasks(MD))).toBe('Task 1 of 3: Add the store');
    expect(subChatTitle(taskBrief(SPEC, 9, 9, false), specTasks(MD))).toBe('Task 9 of 9');
    expect(subChatTitle(taskBrief(SPEC, 1, 2, false), specTasks(MD))).toBe('Task 1 of 2');
    expect(subChatTitle(taskBrief(SPEC, 2, 3, false))).toBe('Task 2 of 3');
  });
});

describe('specTasks', () => {
  it('reads only the Tasks section', () => {
    expect(specTasks(MD)).toEqual(['Add the store', 'Wire it up (blocked)', 'Write docs']);
  });
});
