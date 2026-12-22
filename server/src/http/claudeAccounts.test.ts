import { expect, it } from 'bun:test';
import type { ProviderLogin } from '../agent/types.js';
import { claudeAccounts, sameAccountRow } from './claudeAccounts.js';

type Who = NonNullable<ProviderLogin['account']>['who'];
const login = (slot: string, who: Who): ProviderLogin => ({
  id: `claude:${slot}`,
  name: slot,
  state: who?.signedIn ? 'in' : 'none',
  run: null,
  account: { slot, who },
});
const sam = { signedIn: true, email: 'sam@example.com', org: 'Sam', orgId: 'org-1' };
const work = { signedIn: true, email: 'sam@work.example', org: 'Example Ltd', orgId: 'org-2' };
const out = { signedIn: false };
const same = (...who: Who[]) => {
  const logins = ['Personal', 'Work', 'Enterprise'].map((slot, i) => login(slot, who[i] ?? null));
  return { notes: claudeAccounts(logins).map((a) => a.same), row: sameAccountRow(logins)?.text };
};
const none = { notes: [undefined, undefined, undefined], row: undefined };

it('is the same account only with the same email and organisation', () => {
  expect(same(sam, work, out)).toEqual(none);
  expect(same(sam, { ...sam, email: 'Sam@Example.com', org: 'Renamed' }, work)).toEqual({
    notes: ['Same account as Work', 'Same account as Personal', undefined],
    row: 'Personal and Work are signed in to the same Claude account',
  });
  expect(same(sam, sam, sam)).toEqual({
    notes: [
      'Same account as Work and Enterprise',
      'Same account as Personal and Enterprise',
      'Same account as Personal and Work',
    ],
    row: 'Personal, Work and Enterprise are signed in to the same Claude account',
  });
  // One person in two organisations has two accounts.
  expect(same(work, sam, { ...work, orgId: 'org-3', org: 'Example Enterprise' })).toEqual(none);
});

it('never matches accounts that are signed out or not known', () => {
  expect(same(out, out, null)).toEqual(none);
  expect(same(null, null, null)).toEqual(none);
  expect(same({ signedIn: true }, { signedIn: true }, sam)).toEqual(none);
});

it('leaves out logins that are no Claude account, and the organisation id', () => {
  const codex: ProviderLogin = { id: 'codex', name: 'Codex', state: 'in', run: null };
  expect(claudeAccounts([login('Work', work), codex])).toEqual([
    { id: 'claude:Work', slot: 'Work', state: 'in', email: 'sam@work.example', org: 'Example Ltd' },
  ]);
});
