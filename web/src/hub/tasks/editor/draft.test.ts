import { describe, expect, it } from 'bun:test';
import { pendingPatch } from './draft';

describe('pendingPatch', () => {
  it('trims the title and keeps the old one when the field is blank', () => {
    expect(pendingPatch('  Call Kim again ', 'notes', { title: 'Call Kim', text: 'notes' })).toEqual({
      title: 'Call Kim again',
    });
    expect(pendingPatch('   ', 'notes', { title: 'Call Kim', text: 'notes' })).toEqual({});
  });
});
