import { expect, it } from 'bun:test';
import { sectionName } from './sections';

it('cleans section names', () => {
  expect(sectionName(' a  b ')).toBe('a b');
});
