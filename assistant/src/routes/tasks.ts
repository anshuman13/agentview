import { isProfile } from '../core/db.js';
import { logError, once } from '../core/once.js';
import { finishTask, snoozeTask } from '../jobs/remind.js';
import { parseTask } from '../meetings/parse.js';
import { HUB_URL, summarizeSlack } from '../slack/slack.js';
import { pushNtfy } from '../../../shared/node/ntfy.js';
import { learnPeople } from '../slack/people.js';
import { mineFaq } from '../slack/faq.js';
import { learnCorrections } from '../slack/corrections.js';
import { learnFromChat, type ChatEvent } from '../wiki/learn.js';
import { learnVoice } from '../slack/voice.js';
import { acceptAsk, skipAsk } from '../slack/slackSave.js';
import {
  autopilotConfig,
  autopilotState,
  leaveOut,
  replyHistory,
  replyExtra,
  replyNow,
  saveAutopilot,
} from '../slack/autopilot.js';
import { askFirst, NotAsked } from '../slack/askFirst.js';
import { errText } from '../../../shared/util.js';
import { keepPhoto } from '../thread/photos.js';
import { body, fail, readJson, send, type HubCtx, type Routes } from './http.js';

function taskAction(act: typeof finishTask) {
  return ({ res, url, getDb }: HubCtx) => {
    const profile = url.searchParams.get('profile') ?? '';
    const ok = isProfile(profile) && act(getDb(), profile, url.searchParams.get('id') ?? '');
    send(res, ok ? 200 : 404, ok ? { ok } : { error: 'No such task' });
  };
}

function accept(source: 'slack' | 'gmail', name: string) {
  return ({ res, url, getDb }: HubCtx) => {
    const ok = acceptAsk(getDb(), url.searchParams.get('id') ?? '', source);
    send(res, ok ? 200 : 404, ok ? { ok } : { error: `No such ${name} task` });
  };
}

export const taskRoutes: Routes = {
  'POST /parse': async (c) => {
    const data = await body<{ profile?: unknown; text?: unknown }>(c, 20_000);
    if (!data) return;
    if (!isProfile(data.profile) || typeof data.text !== 'string' || !data.text.trim()) {
      send(c.res, 400, { error: 'Missing profile or text' });
      return;
    }
    try {
      send(c.res, 200, await parseTask(data.text.trim()));
    } catch (err) {
      send(c.res, 502, { error: errText(err) });
    }
  },

  // A photo for an answer to a job. The answer then names it as [Image: <name>].
  'POST /photo': async (c) => {
    const data = await body<{ mime?: unknown; data?: unknown }>(c, 5_000_000);
    if (!data) return;
    try {
      send(c.res, 200, { name: await keepPhoto(data.data, data.mime) });
    } catch (err) {
      fail(c.res, err);
    }
  },

  'POST /task/done': taskAction(finishTask),
  'POST /task/snooze': taskAction(snoozeTask),

  'POST /slack/summary': async ({ res, getDb }) => {
    try {
      const r = await once('slack', () => summarizeSlack(getDb()));
      send(res, 200, { added: r.added.length });
    } catch (err) {
      send(res, 502, { error: errText(err) });
    }
  },

  // Mines a support channel into proposed FAQ claims: POST /slack/faq?channel=name&days=90.
  'POST /slack/people': async ({ res, getDb }) => {
    try {
      send(res, 200, await once('people', () => learnPeople(getDb())));
    } catch (err) {
      send(res, 502, { error: errText(err) });
    }
  },
  'POST /slack/faq': async ({ res, url, getDb }) => {
    const channel = (url.searchParams.get('channel') ?? '').replace(/^#/, '');
    const days = Number(url.searchParams.get('days') ?? 90) || 90;
    if (!channel) return send(res, 400, { error: 'channel is required' });
    try {
      send(res, 200, await once(`faq:${channel}`, () => mineFaq(getDb(), channel, days)));
    } catch (err) {
      send(res, 502, { error: errText(err) });
    }
  },

  // Learns how I write from my own Slack messages, for the drafts: POST /slack/voice.
  'POST /slack/voice': async ({ res, getDb }) => {
    try {
      send(res, 200, await once('voice', () => learnVoice(getDb())));
    } catch (err) {
      send(res, 502, { error: errText(err) });
    }
  },

  // Saves or proposes what a finished chat taught: POST /wiki/learn with { chat, title, profile, events } and
  // scripted: false only for a chat whose messages you typed; without it every rule waits for your OK.
  'POST /wiki/learn': async (c) => {
    const data = await body<{
      chat?: unknown;
      title?: unknown;
      folder?: unknown;
      profile?: unknown;
      events?: unknown;
      scripted?: unknown;
    }>(c, 500_000);
    if (!data) return;
    if (!isProfile(data.profile) || typeof data.chat !== 'string' || !data.chat || !Array.isArray(data.events)) {
      send(c.res, 400, { error: 'Missing chat, profile or events' });
      return;
    }
    const chat = {
      chat: data.chat,
      profile: data.profile,
      title: typeof data.title === 'string' ? data.title : '',
      ...(typeof data.folder === 'string' && { folder: data.folder }),
      scripted: data.scripted !== false,
      events: data.events as ChatEvent[],
    };
    let started = false;
    try {
      const r = await once(`learn:${chat.profile}:${chat.chat}`, () => {
        started = true;
        return learnFromChat(c.getDb(), chat);
      });
      send(c.res, 200, started ? r : { skipped: 'running' });
    } catch (err) {
      send(c.res, 502, { error: errText(err) });
    }
  },

  // Turns my edits and skips of drafts into rules for the drafter: POST /slack/corrections.
  'POST /slack/corrections': async ({ res, getDb }) => {
    try {
      send(res, 200, await once('corrections', () => learnCorrections(getDb())));
    } catch (err) {
      send(res, 502, { error: errText(err) });
    }
  },

  'GET /autopilot': ({ res, getDb }) => send(res, 200, autopilotState(getDb())),
  'GET /history': ({ res, url, getDb }) =>
    send(res, 200, { replies: replyHistory(getDb(), url.searchParams.get('who') ?? '') }),
  'POST /autopilot': async (c) => {
    const data = await body<Record<string, unknown>>(c, 20_000);
    if (!data) return;
    const db = c.getDb();
    saveAutopilot(db, { ...autopilotConfig(db), ...data });
    send(c.res, 200, autopilotState(db));
  },

  'POST /autopilot/leave': ({ res, url, getDb }) => {
    const db = getDb();
    const ok = leaveOut(db, url.searchParams.get('id') ?? '');
    send(res, ok ? 200 : 404, ok ? autopilotState(db) : { error: 'This reply is not waiting any more' });
  },

  'POST /slack/accept': accept('slack', 'Slack'),
  'POST /slack/skip': ({ res, url, getDb }) => {
    const id = url.searchParams.get('id') ?? '';
    const ok = skipAsk(getDb(), id, url.searchParams.get('reason') ?? '');
    console.log(`slack skip ${id}: ${ok ? 'skipped' : 'no such ask'}`);
    send(res, ok ? 200 : 404, ok ? { ok } : { error: 'No such Slack task' });
  },
  // My tap on "Ask Alan first" on an open reply, with the reply as I see it.
  'POST /slack/ask': async (c) => {
    const data = await body<{ text?: unknown }>(c, 20_000);
    if (!data) return;
    const id = c.url.searchParams.get('id') ?? '';
    const text = typeof data.text === 'string' ? data.text : undefined;
    try {
      const r = await once(`ask:${id}`, () => askFirst(c.getDb(), id, text));
      send(c.res, r ? 200 : 404, r ?? { error: 'No question to ask for this reply' });
    } catch (err) {
      logError(`slack ask ${id}`, err);
      send(c.res, err instanceof NotAsked ? 409 : 502, { error: errText(err) });
    }
  },
  'POST /slack/reply': async ({ req, res, url, getDb }) => {
    const id = url.searchParams.get('id') ?? '';
    const edited = url.searchParams.get('edited') === '1';
    const data = (await readJson(req, 20_000).catch(() => null)) as { text?: string } | null;
    const text = typeof data?.text === 'string' ? data.text : undefined;
    const run = () =>
      once(`reply:${id}`, () => replyNow(getDb(), autopilotConfig(getDb()), id, Date.now(), undefined, edited, text));
    // The post takes longer than a push action waits, so a push gets 202 at once and the result comes as a second push.
    if (text === undefined) {
      send(res, 202, { ok: true });
      run().then(
        (r) => {
          console.log(`slack reply ${id} (push): ${r?.status ?? 'no draft'}`);
          if (r && r.status !== 'sent')
            void pushNtfy(
              r.status === 'answered' ? 'Not sent: someone answered first' : 'Not sent: the thread changed',
              '',
              '',
              r.url ?? '',
              '',
              replyExtra('failed', id),
            );
          else if (r) void pushNtfy('Reply sent', '', '', r.url ?? '', '', replyExtra('finished', id));
          else void pushNtfy('Not sent: no draft for this ask', '', '', '', '', replyExtra('failed', id));
        },
        (err) => {
          console.error(`slack reply ${id} (push): ${errText(err)}`);
          void pushNtfy(
            'Reply not sent',
            '',
            errText(err),
            '',
            `http, Retry, ${HUB_URL}/slack/reply?id=${encodeURIComponent(id)}, method=POST, clear=true`,
            replyExtra('failed', id),
          );
        },
      );
      return;
    }
    try {
      const r = await run();
      console.log(`slack reply ${id}: ${r?.status ?? 'no draft'}`);
      send(res, r ? 200 : 404, r ?? { error: 'No Slack ask with a draft' });
    } catch (err) {
      console.error(`slack reply ${id}: ${errText(err)}`);
      send(res, 502, { error: errText(err) });
    }
  },
  'POST /gmail/accept': accept('gmail', 'Gmail'),
};
