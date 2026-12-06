import { describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as data from '../data';
import type { ItemRow } from '../data/sync';

vi.mock('../data', () => ({ ...data, useAssistantStore: () => ({}) }));

const { ActionRow } = await import('./ActionRow');

const row = (at: number) =>
  ({ id: 'a1', profile: 'work', title: 'Send the rollout plan', status: 'open', at }) as ItemRow;
const render = (r: ItemRow) => renderToStaticMarkup(<ActionRow row={r} />);

describe('ActionRow', () => {
  it('shows Overdue on an open action due yesterday', () => {
    const html = render(row(Date.now() - 86_400_000));
    expect(html).toContain('badge late">Overdue<');
    expect(html).not.toContain('Late');
  });

  it('shows no late badge on an open action due tomorrow', () => {
    const html = render(row(Date.now() + 86_400_000));
    expect(html).not.toContain('badge late');
    expect(html).not.toContain('Overdue');
  });
});
