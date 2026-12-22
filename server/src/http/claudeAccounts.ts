import type { ClaudeAccount, SetupRow } from '../../../shared/workspace/setup.js';
import type { ProviderLogin, Who } from '../agent/types.js';

type Slot = ProviderLogin & { account: NonNullable<ProviderLogin['account']> };

const slots = (logins: ProviderLogin[]) => logins.filter((l): l is Slot => !!l.account);

// One email can belong to several organisations, each with its own plan and limits, so both must match.
const isSame = (a: Who | null, b: Who | null) =>
  !!a?.signedIn &&
  !!b?.signedIn &&
  !!a.email &&
  a.email.toLowerCase() === b.email?.toLowerCase() &&
  (a.orgId ?? a.org) === (b.orgId ?? b.org);

const twins = (all: Slot[], one: Slot) => all.filter((o) => o !== one && isSame(o.account.who, one.account.who));

const list = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
const named = (all: Slot[]) => list(all.map((s) => s.account.slot));

export function claudeAccounts(logins: ProviderLogin[]): ClaudeAccount[] {
  const all = slots(logins);
  return all.map((s) => {
    const { slot, who } = s.account;
    const same = twins(all, s);
    return {
      id: s.id,
      slot,
      state: s.state,
      ...(who?.email && { email: who.email }),
      ...(who?.org && { org: who.org }),
      ...(same.length && { same: `Same account as ${named(same)}` }),
    };
  });
}

// The setup row for slots that hold one account. Home shows it, so it names the slots and not the email.
export function sameAccountRow(logins: ProviderLogin[]): SetupRow | null {
  const all = slots(logins);
  const same = all.filter((s) => twins(all, s).length);
  if (!same.length) return null;
  return {
    id: 'same-account',
    state: 'failing',
    text: `${named(same)} are signed in to the same Claude account`,
    action: { label: 'Show accounts', kind: 'page', value: 'models' },
  };
}
