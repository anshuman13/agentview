import { expect, it } from 'bun:test';
import { oldDays } from './backups';

it('drops days over 8 weeks old and never the newest', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  expect(oldDays(['2026-12-22', '2026-10-28', '2026-10-20'], now)).toEqual(['2026-10-20']);
  expect(oldDays(['2026-09-01', '2026-08-01'], now)).toEqual(['2026-08-01']);
});
