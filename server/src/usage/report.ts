import { ACCOUNT_NAME, type Provider, type UsageAccount, type UsageReport } from '../../../shared/protocol.js';
import { burnRate, helperAdvice } from '../../../shared/build/build.js';
import { limitLabel } from '../../../shared/workspace/providers.js';
import { provider, providerIds, providerOf } from '../agent/registry.js';
import { latestSample, localDays, samplesSince, tokensByDay, type UsageKey } from './store.js';

import { WEEK } from '../../../shared/time.js';

// The keys each provider samples: the logged-in Claude accounts, then Codex when it is signed in.
export const usageKeys = async () =>
  (
    await Promise.all(
      providerIds().map((p) =>
        provider(p)
          .usage.keys()
          .catch(() => [] as UsageKey[]),
      ),
    )
  ).flat();

export async function usageReport(
  days = 30,
  now = Date.now(),
  keys: Promise<UsageKey[]> = usageKeys(),
): Promise<UsageReport> {
  const { list, since } = localDays(days, now);
  return {
    accounts: (await keys)
      .filter((k): k is UsageAccount['account'] => k !== 'openrouter')
      .map((account) => {
        const byDay = new Map(tokensByDay(account, since).map((d) => [d.day, d]));
        return {
          account,
          name: account === 'codex' ? 'Codex' : ACCOUNT_NAME[account],
          latest: latestSample(account),
          series: samplesSince(account, now - WEEK),
          days: list.map((day) => byDay.get(day) ?? { day, input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }),
        };
      }),
  };
}

// The samples a chat's usage is measured by: its provider, and for Claude the account the chat is on.
export function usageKey(o: { chat?: string; provider?: Provider }): UsageKey | undefined {
  return provider(o.chat ? providerOf(o.chat) : (o.provider ?? 'claude')).usage.chatKey(o.chat);
}

// How many more subagents a chat running `agents` agents (itself included) may start now, from the last 15 minutes of burn.
export function helperReport(
  agents: number,
  key: UsageKey | undefined = provider('claude').usage.chatKey(),
  now = Date.now(),
) {
  if (key === 'openrouter') return { helpers: 0, why: 'no helper agents on this provider' };
  const latest = key ? latestSample(key) : null;
  const label = key === 'codex' ? limitLabel('codex') : key ? limitLabel('claude', key) : undefined;
  if (!key || !latest?.fiveHour) return { helpers: 0, why: `no ${label ? `${label} ` : ''}5-hour usage known` };
  const rate = burnRate(samplesSince(key, now - 15 * 60_000));
  return helperAdvice(
    {
      pct: latest.fiveHour.pct,
      resetsAt: latest.fiveHour.resetsAt,
      rate,
      weekPct: latest.week?.pct ?? null,
      agents,
      label,
    },
    now,
  );
}
