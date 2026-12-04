import { describe, expect, it } from 'bun:test';
import type { ItemRow } from '../data/sync';
import type { Meeting } from '../data/wiki/wiki';
import { meetingTitles, taskMetaParts } from './taskMeta';

const meeting = (id: string, title: string | null) => ({ id, profile: 'work', deleted: 0, state: 'live', title }) as unknown as Meeting;

describe('meetingTitles', () => {
  it('names an untitled live meeting Untitled and gives nothing for an unknown one', () => {
    const titles = meetingTitles([meeting('a', null), meeting('b', '  '), meeting('c', 'Sync')]);
    expect(titles('work:a')).toBe('Untitled');
    expect(titles('work:b')).toBe('Untitled');
    expect(titles('work:c')).toBe('Sync');
    expect(titles('work:x')).toBeUndefined();
  });

  it('gives a task from an untitled meeting the origin Untitled', () => {
    const titles = meetingTitles([meeting('a', null)]);
    const row = { id: 't', profile: 'work', title: 'Send the deck', text: null, status: 'open', meeting_id: 'a', source: null, people: null } as unknown as ItemRow;
    expect(taskMetaParts(row, titles).origin).toBe('Untitled');
  });
});
