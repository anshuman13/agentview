import { useMemo, useRef, useState } from 'react';
import { useAssistantStore, useAssistantData, useCodex } from './data';
import { live, proposals, type Brief, type Chat, type Job, type Meeting, type Run } from './data/wiki/wiki';
import { errorText, reviewedSince } from './data/tasks/engine';
import { actionsOf } from './data/meetings/meetings';
import { followUpText } from './data/meetings/meetingMarkdown';
import { rowKey, type ItemRow } from './data/sync';
import { canRunNow, runNow } from './jobs/schedule';
import { failedJobs } from '../../../shared/tasks/jobRuns';
import { CAP, endedMeetings, groupNeeds, rankNeeds, untracked } from './data/tasks/needsYou';
import { needsYou } from './summary/needsYou';
import { ago, firstLine, plural, safeHref } from '../ui/util';
import { MenuItem, sectionCount, SectionHeader, toast } from '../ui';
import { AskRow } from './AskRow';
import { CardRow } from './overview/CardRow';
import { replyQueue, staleAsks, STALE_DAYS } from './overview/ReplyQueue';
import { copyText, openMeeting, setView, useView } from './view';
import type { useSplit } from './tasks/split';
import { dismissedKeys, withDismissal } from '../../../shared/chat/dismissed';
import { chatName, jobName, meetingTitle, assertNever } from '../../../shared/util';

const waitKey = (c: Chat) => `${c.profile}:${c.id}:${c.last_at ?? ''}`;
const urlKey = (u: string | null | undefined) => (safeHref(u) ? [`url:${safeHref(u)}`] : []);

type Bullet = { title: string; url: string | null; why: string };
export type Need =
  | { kind: 'dm'; chat: Chat; keys: string[] }
  | { kind: 'slack'; x: Bullet; brief: Brief; keys: string[] }
  | { kind: 'failedJob'; job: Job; run: Run; canRun: boolean; keys: string[] }
  | { kind: 'justEnded'; meeting: Meeting; actions: ItemRow[]; keys: string[] }
  | { kind: 'staleAsks'; count: number; oldest: number; keys: string[] }
  | { kind: 'wiki'; count: number; keys: string[] };

const NOTED = 'Saved as a note';
const NOTE_FAILED = 'Could not save the note. The item is still here.';
const JUST_ENDED_MS = 2 * 3600_000;

const bulletKey = (x: Bullet) => x.url ?? x.title;
// Dismissed bullets are stored on the brief row, so every device hides them.
const dismissedOf = (b: Brief) => dismissedKeys(b.dismissed);

// What waits on my reply or decision, once each: stale Reply queue asks, DMs waiting, the Slack brief's "Needs you" bullets,
// failed jobs, wiki claims to review and one row per just-ended meeting with open actions. Overdue, at-risk and suggested tasks are not here.
export function useNeedsYou(s: ReturnType<typeof useSplit>, now: number) {
  const store = useAssistantStore();
  const snap = useAssistantData();
  const { facts } = useCodex();
  const { filter } = useView();
  const pending = useRef(new Set<string>());
  const minute = Math.floor(now / 60000);
  const rows = useMemo(() => {
    const dms = live(snap.chats)
      .filter((c) => c.kind === 'dm' && c.waiting === 1 && (filter === 'all' || c.profile === filter))
      .sort((a, b) => (b.last_at ?? 0) - (a.last_at ?? 0));
    // A Slack summary older than the stale-ask age is out of date; its bullets are not shown.
    const brief = snap.briefs
      .filter(
        (b) =>
          !b.deleted &&
          b.kind === 'slack' &&
          (filter === 'all' || b.profile === filter) &&
          minute * 60000 - (b.to_at ?? 0) <= STALE_DAYS * 86400_000,
      )
      .sort((a, b) => (b.to_at ?? 0) - (a.to_at ?? 0))[0];
    const bullets = brief?.text
      ? untracked(
          needsYou(brief.text).filter((x) => !dismissedOf(brief).includes(bulletKey(x))),
          snap.items,
          brief.profile,
        )
      : [];
    const ended = s.meetingsToday.filter(
      (m) => m.ends_at != null && m.ends_at <= minute * 60000 && minute * 60000 - m.ends_at < JUST_ENDED_MS,
    );
    const old = staleAsks(replyQueue(s.asks, minute * 60000), minute * 60000);
    const failed = failedJobs(
      snap.jobs.filter((j) => filter === 'all' || j.profile === filter),
      snap.runs,
      now,
    );
    const claims = proposals(facts).length;
    return rankNeeds<Need>([
      old.length
        ? [{ kind: 'staleAsks', count: old.length, oldest: Math.min(...old.map(reviewedSince)), keys: ['stale-asks'] }]
        : [],
      dms.map((chat) => ({ kind: 'dm', chat, keys: [`chat:${chat.profile}:${chat.id}`, ...urlKey(chat.url)] })),
      bullets.map((x) => ({
        kind: 'slack',
        x,
        brief: brief!,
        keys: urlKey(x.url).length ? urlKey(x.url) : [`slack:${x.title}`],
      })),
      failed.map(({ job, run }) => ({
        kind: 'failedJob',
        job,
        run,
        canRun: canRunNow(job, snap.runs, now),
        keys: [`job:${rowKey(job)}`],
      })),
      endedMeetings(ended, (m) => actionsOf(snap.items, m).filter((r) => r.status === 'open')).map(
        ({ meeting, actions }) => ({ kind: 'justEnded', meeting, actions, keys: [`meeting:${rowKey(meeting)}`] }),
      ),
      claims ? [{ kind: 'wiki', count: claims, keys: ['wiki-claims'] }] : [],
    ]);
  }, [snap.chats, snap.briefs, snap.items, snap.jobs, snap.runs, facts, filter, s, minute]);
  // A dismissed DM stops waiting on the hub, so every device hides it until a new message.
  const hideChat = (c: Chat) => void store.editRow('chats', c, { waiting: 0 });
  const unhideChat = (c: Chat) => void store.editRow('chats', c, { waiting: 1 });
  const current = (b: Brief) => store.snapshot().briefs.find((r) => r.profile === b.profile && r.id === b.id) ?? b;
  const hideBullet = (b: Brief, x: Bullet) =>
    void store.editRow('briefs', b, { dismissed: withDismissal(current(b).dismissed, bulletKey(x), true, Date.now()) });
  const unhideBullet = (b: Brief, x: Bullet) =>
    void store.editRow('briefs', b, {
      dismissed: withDismissal(current(b).dismissed, bulletKey(x), false, Date.now()),
    });
  const dismissChat = (c: Chat) => {
    hideChat(c);
    toast('Dismissed', { undo: () => unhideChat(c) });
  };
  const dismissBullet = (b: Brief, x: Bullet) => {
    hideBullet(b, x);
    toast('Dismissed', { undo: () => unhideBullet(b, x) });
  };
  const capture = (
    key: string,
    title: string,
    profile: Chat['profile'],
    type: 'task' | 'note',
    fill: (r: ItemRow) => Promise<unknown> | undefined,
    hide: () => void,
    unhide: () => void,
  ) => {
    if (pending.current.has(key)) return;
    pending.current.add(key);
    void store
      .capture(title, type, profile)
      .then(async (r) => {
        await fill(r);
        return r;
      })
      .then(
        (r) => {
          hide();
          toast(type === 'note' ? NOTED : 'Added to Tasks', {
            undo: () => {
              pending.current.delete(key);
              unhide();
              void store.update(r, { deleted: 1 });
            },
          });
        },
        (err) => {
          pending.current.delete(key);
          toast(type === 'note' ? NOTE_FAILED : `Could not add: ${errorText(err)}`);
        },
      );
  };
  const chatTask = (c: Chat) => {
    const name = chatName(c);
    capture(
      waitKey(c),
      `Reply to ${name}`,
      c.profile,
      'task',
      (r) =>
        store.update(r, {
          text: [c.summary, safeHref(c.url)].filter(Boolean).join('\n\n') || null,
          source: 'slack',
          people: `${name} · DM`,
        }),
      () => hideChat(c),
      () => unhideChat(c),
    );
  };
  const bulletTask = (b: Brief, x: Bullet) => {
    capture(
      bulletKey(x),
      x.why ? `${x.title}: ${x.why}` : x.title,
      b.profile,
      'task',
      (r) => (x.url ? store.update(r, { text: x.url }) : undefined),
      () => hideBullet(b, x),
      () => unhideBullet(b, x),
    );
  };
  const chatNote = (c: Chat) => {
    capture(
      waitKey(c),
      [chatName(c), c.summary].filter(Boolean).join(': '),
      c.profile,
      'note',
      (r) => (safeHref(c.url) ? store.update(r, { text: safeHref(c.url) }) : undefined),
      () => hideChat(c),
      () => unhideChat(c),
    );
  };
  const bulletNote = (b: Brief, x: Bullet) => {
    capture(
      bulletKey(x),
      x.why ? `${x.title}: ${x.why}` : x.title,
      b.profile,
      'note',
      (r) => (x.url ? store.update(r, { text: x.url }) : undefined),
      () => hideBullet(b, x),
      () => unhideBullet(b, x),
    );
  };
  const runAgain = (j: Job) => runNow(store, j);
  return { rows, runAgain, dismissChat, dismissBullet, chatTask, bulletTask, chatNote, bulletNote };
}

// Title, meta and what opening does for one Needs you row; the sheet adds swipe, menu and action, the Overview preview uses it plain.
export function needLine(x: Need, onShowOld: () => void): { title: string | null; meta: string; open: () => void } {
  switch (x.kind) {
    case 'justEnded':
      return {
        title: meetingTitle(x.meeting),
        meta: `Just ended · ${plural(x.actions.length, 'action')} for you`,
        open: () => openMeeting(x.meeting),
      };
    case 'failedJob':
      return {
        title: `${jobName(x.job)} failed`,
        meta: [firstLine(x.run.output), ago(x.run.finished_at!, ' ago')].filter(Boolean).join(' · '),
        open: () => setView({ list: 'jobs', open: rowKey(x.job) }),
      };
    case 'staleAsks':
      return {
        title: `${plural(x.count, 'ask')} older than ${STALE_DAYS} days`,
        meta: `oldest ${ago(x.oldest)}`,
        open: onShowOld,
      };
    case 'wiki':
      return {
        title: `${x.count} wiki ${x.count === 1 ? 'claim waits' : 'claims wait'} for you`,
        meta: 'Review all',
        open: () => setView({ list: 'wiki', open: 'review', anchor: null, person: null }),
      };
    case 'dm':
      return {
        title: chatName(x.chat),
        meta: `DM · ${x.chat.last_at ? `${ago(x.chat.last_at, ' ago')} · ` : ''}${x.chat.summary ?? ''}`,
        open: () => {
          if (x.chat.name?.trim()) setView({ person: x.chat.name.trim() });
        },
      };
    case 'slack':
      return {
        title: x.x.title,
        meta: `Slack${x.x.why ? ` · ${x.x.why}` : ''}`,
        open: () => setView({ list: 'summary', open: null }),
      };
    default:
      return assertNever(x);
  }
}

export function NeedsYou({
  n,
  now,
  onShowOld,
}: {
  n: ReturnType<typeof useNeedsYou>;
  now: number;
  onShowOld: () => void;
}) {
  const [expanded, setExpanded] = useState<string[]>([]);
  if (!n.rows.length) return null;
  const openReview = () => setView({ list: 'wiki', open: 'review', anchor: null, person: null });
  const slackLink = (url: string | null | undefined) =>
    safeHref(url) && (
      <MenuItem icon="link" href={safeHref(url)!}>
        Open in Slack
      </MenuItem>
    );
  const rowOf = (x: Need) => {
    switch (x.kind) {
      case 'justEnded': {
        const m = x.meeting;
        return (
          <CardRow
            key={x.keys[0]}
            title={meetingTitle(m)}
            meta={`Just ended · ${plural(x.actions.length, 'action')} for you`}
            onOpen={() => openMeeting(m)}
            menu={
              <MenuItem icon="mail" onClick={() => copyText(followUpText(m, x.actions), 'Follow-up copied')}>
                Copy follow-up
              </MenuItem>
            }
          />
        );
      }
      case 'failedJob': {
        const { job, run } = x;
        return (
          <CardRow
            key={x.keys[0]}
            title={`${jobName(job)} failed`}
            meta={[firstLine(run.output), ago(run.finished_at!, ' ago')].filter(Boolean).join(' · ')}
            onOpen={() => setView({ list: 'jobs', open: rowKey(job) })}
            action={{
              icon: 'play',
              label: 'Run again',
              disabled: !x.canRun,
              run: () => {
                n.runAgain(job);
              },
            }}
          />
        );
      }
      case 'staleAsks':
        return (
          <CardRow
            key="stale-asks"
            title={`${plural(x.count, 'ask')} older than ${STALE_DAYS} days`}
            meta={`oldest ${ago(x.oldest)}`}
            onOpen={onShowOld}
          />
        );
      case 'wiki':
        return (
          <CardRow
            key="wiki-claims"
            title={`${x.count} wiki ${x.count === 1 ? 'claim waits' : 'claims wait'} for you`}
            meta="Review all"
            onOpen={openReview}
            action={{ icon: 'check', label: 'Review', run: openReview }}
          />
        );
      case 'dm': {
        const c = x.chat;
        return (
          <CardRow
            key={c.profile + c.id}
            title={chatName(c)}
            meta={`DM · ${c.last_at ? `${ago(c.last_at, ' ago')} · ` : ''}${c.summary ?? ''}`}
            onOpen={() => {
              if (c.name?.trim()) setView({ person: c.name.trim() });
            }}
            menu={
              <>
                <MenuItem icon="add" onClick={() => n.chatTask(c)}>
                  Make task
                </MenuItem>
                {slackLink(c.url)}
                <MenuItem icon="note" onClick={() => n.chatNote(c)}>
                  Nothing asked
                </MenuItem>
                <MenuItem icon="close" onClick={() => n.dismissChat(c)}>
                  Dismiss
                </MenuItem>
              </>
            }
          />
        );
      }
      case 'slack':
        return (
          <CardRow
            key={x.keys[0]}
            title={x.x.title}
            meta={`Slack${x.x.why ? ` · ${x.x.why}` : ''}`}
            onOpen={() => setView({ list: 'summary', open: null })}
            menu={
              <>
                <MenuItem icon="add" onClick={() => n.bulletTask(x.brief, x.x)}>
                  Make task
                </MenuItem>
                {slackLink(x.x.url)}
                <MenuItem icon="note" onClick={() => n.bulletNote(x.brief, x.x)}>
                  Nothing asked
                </MenuItem>
                <MenuItem icon="close" onClick={() => n.dismissBullet(x.brief, x.x)}>
                  Dismiss
                </MenuItem>
              </>
            }
          />
        );
      default:
        return assertNever(x);
    }
  };
  return (
    <>
      {groupNeeds(n.rows).map((g) => {
        const all = expanded.includes(g.key);
        return (
          <section key={g.key}>
            <SectionHeader label={g.label} count={sectionCount(g.rows.length)} />
            <div className="as-group ov-queue-group">
              {(all ? g.rows : g.rows.slice(0, CAP)).map(rowOf)}
              {!all && g.rows.length > CAP && (
                <AskRow title={`Show all ${g.rows.length}`} onClick={() => setExpanded([...expanded, g.key])} />
              )}
            </div>
          </section>
        );
      })}
    </>
  );
}
