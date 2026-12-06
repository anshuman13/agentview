import { useMemo, useState, type ReactNode } from 'react';
import { matcher, queryWords } from '../codex/data/ask/match';
import { notice, send, useStore } from '../app/store';
import { attentionPost } from './sessionApi';
import { IconButton, ListRow, SectionHeader } from '../ui';
import { ATTENTION_LABEL, type AttentionItem } from '../../../shared/protocol';
import { ago } from '../ui/util';
import { PullState, usePullRequests } from '../ops/pulls';

const PR_KINDS = new Set<AttentionItem['kind']>(['review', 'ci', 'changes', 'ready', 'stale']);
const ATTENTION_ICON: Record<AttentionItem['kind'], string> = {
  ci: 'error',
  changes: 'request-changes',
  review: 'eye',
  ready: 'check',
  issue: 'issues',
  stale: 'history',
  commit: 'git-commit',
  deploy: 'rocket',
};

// Chats waiting on the user plus GitHub items the server flagged (failing CI, reviews, assigned issues).
export function NeedsYou({ n, filter, children }: { n: number; filter: string; children: ReactNode }) {
  const all = useStore((s) => s.attention);
  const items = useMemo(() => {
    const words = queryWords(filter);
    return words.length ? all.filter((it) => matcher(words)(it.repo, it.title)) : all;
  }, [all, filter]);
  const cwd = useStore((s) => s.session.cwd);
  const live = useStore((s) => s.live);
  const prs = usePullRequests(cwd);
  const [busy, setBusy] = useState<string | null>(null);
  if (n + items.length === 0) return null;
  const pullOf = (it: AttentionItem) =>
    it.cwd === cwd && PR_KINDS.has(it.kind) ? prs.find((p) => p.number === it.number) : undefined;
  const ask = async (it: AttentionItem) => {
    setBusy(it.id);
    try {
      const r = await attentionPost('/api/attention/ask', it.id);
      if (r.error) notice(r.error);
      else send({ type: 'view', id: r.id });
    } catch {
      notice('Could not ask the agent');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="tree needs">
      <SectionHeader className="needs-head" label="Needs you" count={n + items.length} />
      {children}
      {items.map((it) => (
        <ListRow
          key={it.id}
          size="nav"
          className={`attention ${it.kind} ${busy === it.id ? 'removing' : ''}`}
          tip={`${ATTENTION_LABEL[it.kind]}\n${it.title}\n${it.url}`}
          icon={ATTENTION_ICON[it.kind]}
          label={`${it.number ? `#${it.number} ` : ''}${it.title}`}
          description={
            <>
              {it.repo} ·{' '}
              {it.fixing ? (
                <span className="fixing">Fixing in {live.find((c) => c.id === it.fixing)?.title ?? 'a chat'}</span>
              ) : (
                ATTENTION_LABEL[it.kind]
              )}
            </>
          }
          trailing={pullOf(it) ? <PullState pr={pullOf(it)!} /> : ago(it.since)}
          actions={
            <>
              <IconButton icon="sparkle" label="Ask the agent to handle this" onClick={() => void ask(it)} />
              <IconButton
                icon="close"
                label="Dismiss until it changes"
                onClick={() =>
                  attentionPost('/api/attention/dismiss', it.id).catch(() =>
                    notice('Could not dismiss. It stays in Needs you.'),
                  )
                }
              />
            </>
          }
          onClick={() => {
            const id = it.chatId ?? it.fixing;
            id ? send({ type: 'view', id }) : window.open(it.url, '_blank');
          }}
        />
      ))}
    </div>
  );
}
