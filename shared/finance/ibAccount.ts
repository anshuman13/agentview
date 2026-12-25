import { mergeImport, type Account, type FinanceData, type Holding } from './finance.js';

// The account of a sync that ran before any account number was known.
export const UNKNOWN_IB = 'IB';

const isIbNumber = (id: string) => /^[A-Z]{1,3}\d+$/.test(id);

// The account the sync saves under.
export const ibAccountId = (accounts: Pick<Account, 'id'>[]): string =>
  accounts.find((a) => isIbNumber(a.id))?.id ?? UNKNOWN_IB;

const dayOf = (r: { accountId: string; day: string }) => `${r.accountId}|${r.day}`;

// Moves what stands under "IB" to the real account, so the same holdings do not count twice. The real account is the one
// the next sync saves under, else `imported`. On a day both have, the synced holdings stay.
export const joinUnknownIb = (data: FinanceData, imported: string): FinanceData => {
  const unknown = data.accounts.find((a) => a.id === UNKNOWN_IB);
  const known = ibAccountId(data.accounts);
  const id = known === UNKNOWN_IB ? imported : known;
  if (!unknown || !isIbNumber(id)) return data;
  const moved = <T extends { accountId: string }>(rows: T[]): T[] =>
    rows.filter((r) => r.accountId === UNKNOWN_IB).map((r) => ({ ...r, accountId: id }));
  const rest = <T extends { accountId: string }>(rows: T[]): T[] => rows.filter((r) => r.accountId !== UNKNOWN_IB);
  const own: FinanceData = {
    accounts: data.accounts.filter((a) => a !== unknown),
    holdings: rest(data.holdings),
    txns: rest(data.txns),
    snapshots: rest(data.snapshots),
  };
  const synced = new Set(own.holdings.filter((h: Holding) => h.conid !== undefined).map(dayOf));
  const days = new Set(own.snapshots.map(dayOf));
  const real = own.accounts.find((a) => a.id === id);
  const name = unknown.name === UNKNOWN_IB ? id : unknown.name;
  const joined = mergeImport(
    own,
    {
      // The source is the sync's, so none of its holdings are left out as a statement's.
      account: { ...unknown, id, name, source: 'IB sync' },
      holdings: moved(data.holdings).filter((h) => !synced.has(dayOf(h))),
      txns: moved(data.txns),
      snapshots: moved(data.snapshots).filter((s) => !days.has(dayOf(s))),
    },
    unknown.updatedAt,
  ).data;
  const account = real ?? { ...unknown, id, name };
  return { ...joined, accounts: joined.accounts.map((a) => (a.id === id ? account : a)) };
};
