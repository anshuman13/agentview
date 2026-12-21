import { expect, it } from 'bun:test';
import { moveCheck } from './taskChecklist';

it('moves a checklist line among the checklist slots', () => {
  const text = 'Plan\n- [ ] a\nnote\n* [x] b\n- [ ] c';
  expect(moveCheck(text, 0, 2)).toBe('Plan\n* [x] b\nnote\n- [ ] c\n- [ ] a');
  expect(moveCheck(text, 2, 0)).toBe('Plan\n- [ ] c\nnote\n- [ ] a\n* [x] b');
  expect(moveCheck(text, 1, 1)).toBe(text);
  expect(moveCheck(text, 0, 3)).toBe(text);
  expect(moveCheck(text, -1, 1)).toBe(text);
  expect(moveCheck('Plan\n- [ ] a', 0, 1)).toBe('Plan\n- [ ] a');
});
