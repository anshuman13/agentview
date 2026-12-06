import { useEffect, useMemo, useState } from 'react';
import type { AssistantStore } from '../data/store';
import type { ItemRow } from '../data/sync';
import { Icon } from '../../ui/Icon';
import { ApprovalCard, ListRow, SectionHeader, SegmentedControl, ShowAll, toast } from '../../ui';
import { clearHistory } from '../replyHistory';

import { LINK_LIMIT, linkDomain, linkPath, linksIn, linkTitle } from '../ask/data/links';
import { tagList } from './AddSheet';

export type Suggestion = { label: string; draft: string };

// The task's suggested replies from the hub's `solutions` JSON, best first; a lone draft is the one suggestion.
export function suggestionsOf(row: Pick<ItemRow, 'draft' | 'solutions'>): Suggestion[] {
  let list: Suggestion[] = [];
  try {
    const parsed: unknown = row.solutions ? JSON.parse(row.solutions) : [];
    if (Array.isArray(parsed))
      list = parsed
        .filter((s): s is Suggestion => typeof s?.label === 'string' && typeof s?.draft === 'string')
        .slice(0, 3);
  } catch {
    list = [];
  }
  if (!list.length && row.draft) list = [{ label: 'Reply', draft: row.draft }];
  else if (row.draft && list[0] && list[0].draft !== row.draft) list[0] = { ...list[0], draft: row.draft };
  return list;
}

// The reply of a Slack ask as an approval card: Send posts it in the thread as me, the pencil edits it first,
// Not now drops it. With more than one suggestion a segmented control picks which one the card shows.
// An ask tagged needs-you by the scan is a decision or something urgent: the draft is a holding line and Send is quiet.
export function Draft({
  row,
  store,
  onEdit,
}: {
  row: ItemRow;
  store: AssistantStore;
  onEdit: (draft: string | null) => void;
}) {
  const mine = tagList(row.tags).includes('needs-you');
  const list = suggestionsOf(row);
  const [pick, setPick] = useState('0');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const chosen = list[Number(pick)] ?? list[0];
  // The text goes with the request, so an edit made a moment ago is what gets posted even before it has synced.
  const send = async (text: string) => {
    setSending(true);
    setError('');
    try {
      const r = await store.sendReply(row.id, text !== (row.draft ?? ''), text);
      if (r.status === 'sent' || r.status === 'dry') clearHistory(row.people);
      toast(
        r.status === 'answered'
          ? 'Not sent: someone already answered in the thread'
          : r.status === 'changed'
            ? 'Not sent: the thread changed since the draft'
            : 'Reply sent',
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };
  // Not now closes the ask on the hub with no reply, so the corrections run sees the dropped draft.
  const skip = async () => {
    setSending(true);
    setError('');
    try {
      await store.skipAsk(row.id);
      toast('Skipped, no reply sent');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };
  if (!chosen) return null;
  return (
    <ApprovalCard
      className="as-draft"
      title={
        mine ? (
          <>
            <Icon name="person" small /> Needs your decision · holding note
          </>
        ) : list.length > 1 ? (
          'Suggestions'
        ) : (
          'Reply in Slack'
        )
      }
      facts={row.people ? [{ label: 'To', value: row.people }] : []}
      extra={
        list.length > 1 ? (
          <SegmentedControl
            label="Suggestion"
            options={list.map((s, i) => ({ value: String(i), label: s.label }))}
            value={pick}
            onChange={setPick}
          />
        ) : undefined
      }
      text={chosen.draft}
      act={mine ? 'Send note' : 'Send'}
      quiet={mine}
      busy={sending}
      error={error}
      onEdit={(t) => onEdit(t || null)}
      onAct={(t) => void send(t)}
      onNotNow={() => void skip()}
    />
  );
}

function LinkRow({ url }: { url: string }) {
  const [title, setTitle] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    const wait = setTimeout(
      () =>
        void linkTitle(url).then((t) => {
          if (current) setTitle(t);
        }),
      500,
    );
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [url]);
  return (
    <ListRow
      size="nav"
      href={url}
      label={title ?? linkDomain(url)}
      description={title ? linkDomain(url) : linkPath(url) || undefined}
      trailing={<Icon name="link-external" small />}
    />
  );
}

// The URLs in the notes as readable rows, from the text as typed.
export function Links({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const urls = useMemo(() => linksIn(text, Infinity), [text]);
  if (!urls.length) return null;
  const shown = all ? urls : urls.slice(0, LINK_LIMIT);
  return (
    <div className="as-links">
      <SectionHeader label="Links" count={urls.length} />
      <div className="ui-group">
        {shown.map((u) => (
          <LinkRow key={u} url={u} />
        ))}
      </div>
      {urls.length > LINK_LIMIT && <ShowAll count={urls.length} open={all} onClick={() => setAll(!all)} />}
    </div>
  );
}
