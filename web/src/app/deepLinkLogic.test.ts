import { describe, expect, it } from 'bun:test';
import { financeLink } from './deepLinkLogic';

const link = (q: string) => financeLink(new URLSearchParams(q));

describe('financeLink', () => {
  it('opens each Finance view, including My finances', () => {
    expect(link('page=finance&view=personal')).toEqual({ symbol: null, view: 'personal' });
    expect(link('page=finance&view=watchlist')).toEqual({ symbol: null, view: 'watchlist' });
  });
  it('opens a stock page over Markets', () => {
    expect(link('page=finance&symbol=abc')).toEqual({ symbol: 'ABC', view: 'markets' });
  });
  it('ignores unknown views and other pages', () => {
    expect(link('page=finance&view=other')).toBeNull();
    expect(link('page=deploy&view=personal')).toBeNull();
  });
});
