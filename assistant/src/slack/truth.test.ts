import { expect, test } from 'bun:test';
import { openDb } from '../core/db.js';
import { askFirst } from './askFirst.js';
import { postQuestion, postReply } from './post.js';
import type { run } from './run.js';
import { saveScan } from './slackSave.js';
import { onlyTrue, saidIn, truthful } from './truth.js';

// Invented requests: what a draft said, and what it may say when nobody did it.
const CLAIMS: [string, string][] = [
  [
    'Hi Grace, the files are under Shared. I asked Alan for the posters.',
    'Hi Grace, the files are under Shared. I will ask Alan for the posters.',
  ],
  ["I've already sent the invite, see you there", 'I will send the invite, see you there'],
  ['i have looked at the logs and checked the numbers', 'i will look at the logs and check the numbers'],
  ['just added you to the org', 'will add you to the org'],
  ['Asked Alan, he knows the van', 'Will ask Alan, he knows the van'],
  ["you've been added to the group", 'you will be added to the group'],
  ['The invite has been sent.', 'The invite will be sent.'],
  ['the labels are sent', 'the labels will be sent'],
  ['Done! We told the print shop.', 'Will do! We will tell the print shop.'],
  ['Hei, jeg har spurt Alan om plakatene.', 'Hei, jeg skal spørre Alan om plakatene.'],
  ['Nå har jeg sendt filene.', 'Nå skal jeg sende filene.'],
  ['Invitasjonen er sendt.', 'Invitasjonen blir sendt.'],
];

test('a draft says what will happen, not what nobody did', () => {
  for (const [said, kept] of CLAIMS) {
    expect(onlyTrue(said)).toBe(kept);
    expect(onlyTrue(kept)).toBe(kept);
  }
});

test('what is no claim keeps its words', () => {
  for (const text of [
    'I will ask Alan for last year’s posters and send them today.',
    'Once I have asked Alan I can tell you more.',
    'Updated plan attached. Which email should I use?',
    'The files are shared under Posters, everybody can open them.',
    'Når jeg har spurt Alan, får du svar.',
    'Did you ask Alan? He has the van. I have a meeting at 10:30.\n\nsee <https://example.com/faq>',
  ])
    expect(onlyTrue(text)).toBe(text);
});

const first = {
  who: 'Alan',
  id: 'U0ALAN',
  question: 'Do you have last year’s posters?',
  will: 'I will ask Alan',
  did: 'I asked Alan',
};

test('a claim counts only with a record the tools gave back', () => {
  const ask = {
    draft: 'I asked Alan yesterday.',
    tier: 'answer' as const,
    records: [{ says: 'I asked Alan', record: '@alan do you have "last year’s" posters?' }],
  };
  const thread = JSON.stringify([{ type: 'text', text: 'me: @alan do you have\n"last year’s" posters?' }]);
  expect(truthful(ask, thread)).toMatchObject({ draft: ask.draft, tier: 'answer' });
  // The record was made up.
  expect(truthful(ask, 'Grace: can I get the posters?')).toMatchObject({
    draft: 'I will ask Alan.',
    tier: 'hold',
  });
});

test('Ask first needs a person and words in the draft that change with it', () => {
  const ask = { draft: 'I will ask Alan for the posters.', tier: 'answer' as const, ask_first: first };
  expect(truthful(ask, '', 'U0ME')).toMatchObject({ ask_first: first, tier: 'hold' });
  expect(truthful({ ...ask, draft: 'I asked Alan for the posters.' }, '').ask_first).toEqual(first);
  for (const bad of [
    { ...ask, draft: 'The posters are under Shared.' },
    { ...ask, ask_first: { ...first, id: 'Alan' } },
    { ...ask, ask_first: { ...first, id: 'U0ME' } },
  ])
    expect(truthful(bad, '', 'U0ME').ask_first).toBeUndefined();
});

test('a step nobody did is not ticked', () => {
  const steps = [
    { text: 'Checked the thread', done: true },
    { text: 'Asked Alan for the posters', done: true },
  ];
  expect(truthful({ steps }, '').steps).toEqual([steps[0], { text: 'Will ask Alan for the posters', done: false }]);
});

test('a changed draft may say what the user wrote themselves', () => {
  const now = 'I asked Alan and sent the plan.';
  expect(onlyTrue(now, saidIn('Hi', 'say that I asked Alan and sent the plan'))).toBe(now);
  expect(onlyTrue('I asked Alan.', saidIn('Hi', 'mention Alan'))).toBe('I will ask Alan.');
});

const URL = 'https://example.com/archives/D0GRACE/p1700000000000100';

function asked() {
  const db = openDb(':memory:');
  const draft = 'The files are under Shared. I will ask Alan for the posters.';
  const { newAsks } = saveScan(
    db,
    {
      chats: [],
      answered: [],
      asks: [
        {
          url: URL,
          from: 'Grace',
          chat: 'DM',
          title: 'Find the posters',
          quote: 'Posters?',
          urgent: false,
          draft,
          ask_first: first,
        },
      ],
    },
    1000,
  );
  const row = () =>
    db.prepare('SELECT draft, solutions, ask_first, status FROM items WHERE id = ?').get(newAsks[0].id) as Record<
      string,
      string
    >;
  return { db, id: newAsks[0].id, row, draft };
}

test('Ask Alan first sends the question and only then changes the reply', async () => {
  const { db, id, row, draft } = asked();
  await expect(askFirst(db, id, undefined, () => Promise.reject(new Error('Slack is away')))).rejects.toThrow();
  expect(row().draft).toBe(draft);
  expect(JSON.parse(row().ask_first).at).toBeUndefined();

  const sent: string[] = [];
  const post = async (user: string, text: string) => {
    expect(row().draft).toBe(draft);
    sent.push(`${user}: ${text}`);
    return URL;
  };
  const r = await askFirst(db, id, undefined, post, () => 5000);
  const now = 'The files are under Shared. I asked Alan for the posters.';
  expect(r).toEqual({ status: 'asked', at: 5000, draft: now });
  expect(row()).toMatchObject({ draft: now, status: 'open' });
  expect(JSON.parse(row().solutions)[0].draft).toBe(now);
  expect(JSON.parse(row().ask_first).at).toBe(5000);
  // A second tap asks nobody again.
  await askFirst(db, id, undefined, post, () => 6000);
  expect(sent).toEqual([`U0ALAN: ${first.question}`]);
});

test('a reply that no longer mentions the question sends none', async () => {
  const { db, id } = asked();
  const post = () => Promise.reject(new Error('posted'));
  await expect(askFirst(db, id, 'The files are under Shared.', post)).rejects.toThrow('no longer says');
  expect(await askFirst(db, 'slack:none', undefined, post)).toBeNull();
});

test('a message without a link was not sent', async () => {
  const says = (url: string) =>
    (async (_p: string, _m: string, tools: { handler: (a: unknown, x: unknown) => unknown }[]) => {
      await tools[0].handler({ url }, {});
      return '';
    }) as unknown as typeof run;
  for (const url of ['none', '', 'I could not post it']) {
    await expect(postReply(URL, 'Hi', says(url))).rejects.toThrow('not posted');
    await expect(postQuestion('U0ALAN', 'Hi', says(url))).rejects.toThrow('not sent');
  }
  expect(await postReply(URL, 'Hi', says(URL))).toBe(URL);
  expect(await postReply(URL, 'Hi', says('answered'))).toBe('answered');
});
