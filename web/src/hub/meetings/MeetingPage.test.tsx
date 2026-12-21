import { describe, expect, it, vi } from 'bun:test';
import * as data from '../data';
import * as ui from '../../ui';
import { stubGlobal } from '../../../../testing';

vi.mock('../data', () => ({
  ...data,
  useAssistantStore: () => ({}),
  useAssistantData: () => ({ items: [], facts: [], meetings: [] }),
  useCodex: () => ({ meetings: [] }),
}));
const snacks: { text: string; undo?: () => void }[] = [];
vi.mock('../../ui', () => ({
  ...ui,
  toast: (text: string, o?: { undo?: () => void }) => snacks.push({ text, undo: o?.undo }),
}));

stubGlobal('window', {});
const { raise } = await import('./Raise');

describe('MeetingPage', () => {
  it('raises a point once per person', async () => {
    const items: Record<string, unknown>[] = [];
    const store = {
      snapshot: () => ({ items }),
      capture: async (text: string, status: string, profile: string) => {
        const r = { id: `r${items.length}`, profile, title: text, text: null, status, deleted: 0 };
        items.push(r);
        return r;
      },
      update: async (r: Record<string, unknown>, patch: Record<string, unknown>) => {
        Object.assign(r, patch);
      },
    };
    await raise(store as never, 'Ship it', 'Sam Lee', 'work');
    await raise(store as never, 'Ship it', 'Sam Lee', 'work');
    await raise(store as never, 'Ship it', 'Kim', 'work');
    expect(items.map((r) => r.people)).toEqual(['Sam Lee', 'Kim']);
    expect(snacks.slice(-3).map((s) => s.text)).toEqual([
      'Raise with Sam next time',
      'Already raised with Sam',
      'Raise with Kim next time',
    ]);
  });
});
