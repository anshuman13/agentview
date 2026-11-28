import { expect, test } from 'bun:test';
import { profileOfPath } from './workspace';

test('the personal Ask folder counts as personal, the work one as work', () => {
  expect(profileOfPath('/Users/a/.agentview/codex-personal', '/Users/a/personal')).toBe('personal');
  expect(profileOfPath('/Users/a/.agentview/codex-work', '/Users/a/personal')).toBe('work');
  expect(profileOfPath('/Users/a/personal/repo', '/Users/a/personal')).toBe('personal');
});
