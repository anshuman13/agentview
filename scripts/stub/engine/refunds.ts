// The build of the approved drawings (desktop-build-2, phone-build) as data: its plan, what each task said and did, and
// how it ended. The shop and its numbers are made up.
import type { BuildNeeds, ChatEvent } from '../../../shared/protocol';
import type { Found, StepOut } from '../../../server/src/session/build/engine/types';

export const SLUG = 'refunds';
export const NOW_FILE = 'pictures/order-now.html';

const screen = (id: string, name: string, change: 'new' | 'layout', why: string, more: object = {}) => ({
  id,
  name,
  app: 'desktop',
  change,
  why,
  ...more,
});
const task = (id: string, name: string, files: string[], what: string, done: string, more: object = {}) => ({
  id,
  name,
  files,
  what,
  done,
  ...more,
});

// What the agent sends with write_plan.
export const PLAN = {
  slug: SLUG,
  title: 'Refunds',
  goal: 'Customers ask for a refund themselves, and staff pay it back from one list.',
  story: [
    { title: 'Customer asks', detail: 'on the order page' },
    { title: 'Staff approves', detail: 'in a new list' },
    { title: 'Money goes back', detail: 'to the same card' },
    { title: 'Customer gets an email', detail: 'with the amount' },
  ],
  parts: [
    {
      id: 'button',
      name: 'Refund button on the order page',
      notice: 'Shows on paid orders that are 30 days old or less.',
      screens: [screen('order', 'Order page', 'layout', 'a button under the items', { now: NOW_FILE })],
      tasks: [
        task(
          'show',
          'Show the button',
          ['src/order/page.tsx'],
          'Put "Ask refund" under the items of a paid order.',
          'A paid order shows the button.',
          {
            screens: ['order'],
            subtasks: [
              {
                name: 'Find the paid orders',
                what: 'Read the payment of the order. One without a payment has no button.',
              },
              { name: 'Put the button under the items', what: 'It is quiet, since Track order stays the main button.' },
              {
                name: 'Say it on a refunded order',
                what: 'It reads Refund asked with the day in place of the button.',
              },
            ],
          },
        ),
        task(
          'age',
          'Hide it on old orders',
          ['src/refund/age.ts'],
          'Count the days from the payment.',
          'An order of 31 days has no button.',
        ),
        task(
          'open',
          'Open the form',
          ['src/order/links.ts'],
          'The button opens the form for this order.',
          'A click on the button opens the form with the items of the order.',
          { screens: ['order'], after: ['show'] },
        ),
      ],
      proof: 'An order of 31 days has no button, and one of 30 days has.',
    },
    {
      id: 'form',
      name: 'Form to pick items and a reason',
      notice: 'They can return one item or the whole order.',
      screens: [screen('form', 'Refund form', 'new', 'pick the items and say why')],
      tasks: [
        task(
          'items',
          'Pick items',
          ['src/refund/items.tsx'],
          'A list of the items with a box to tick.',
          'One item or all of them can be ticked.',
          { screens: ['form'] },
        ),
        task(
          'reason',
          'Pick a reason and send',
          ['src/refund/reason.tsx'],
          'A field for the reason and a Send button.',
          'A sent form is a refund that waits for staff.',
          { screens: ['form'] },
        ),
        task(
          'errors',
          'Error messages',
          ['src/refund/form.tsx', 'src/refund/form.test.ts'],
          'Say what is missing, and keep what was written when sending fails.',
          'The form says what is wrong next to the field.',
          { screens: ['form'], after: ['items', 'reason'] },
        ),
      ],
      proof: 'A refund of one item arrives in the list with its reason.',
    },
    {
      id: 'list',
      name: 'Refund list for staff',
      notice: 'Oldest first. Approve or refuse, with a note.',
      screens: [screen('list', 'Refund list', 'new', 'staff answer every refund here')],
      tasks: [
        task(
          'money',
          'Send the money back',
          ['src/payments/refund.ts'],
          'Pay a refund back to the same card through the payment provider.',
          'A refund in test mode arrives once, also when it is asked for twice.',
          { first: true, refs: ['R1'] },
        ),
        task(
          'page',
          'The list page',
          ['src/staff/refunds.tsx'],
          'A page with the refunds that wait, oldest first.',
          'Three test refunds show in the right order.',
          { after: ['money'] },
        ),
        task(
          'approve',
          'Approve and refuse',
          ['src/staff/answer.ts'],
          'Both answers on each row. Approve pays the money back.',
          'Pressing Approve twice pays once.',
          { screens: ['list'], after: ['page'], refs: ['R1', 'R2'] },
        ),
        task(
          'notes',
          'Notes on a refund',
          ['src/staff/notes.tsx'],
          'A note for the customer with each answer.',
          'The note is saved with the refund.',
          { screens: ['list'], after: ['approve'] },
        ),
      ],
      proof: 'A refund in test mode that arrives once, also when Approve is pressed twice.',
    },
    {
      id: 'email',
      name: 'Email when the money is sent',
      notice: 'Uses the mail setup the shop already has.',
      screens: [],
      tasks: [
        task(
          'text',
          'Email text and layout',
          ['src/mail/refund.html'],
          'Say how much is on its way and when it arrives.',
          'The email reads well with one item and with five.',
        ),
        task(
          'send',
          'Send the email',
          ['src/mail/send.ts'],
          'Send it once the money is on its way.',
          'One test email arrives.',
          { after: ['money', 'text'] },
        ),
      ],
      proof: 'A test email arrives with the right amount.',
    },
  ],
  decisions: [
    { id: 'age', what: 'They can ask for 30 days after they paid.', why: 'Your terms page says 30 days.' },
    { id: 'who', what: 'Staff approve every refund.', why: 'A wrong refund can’t be taken back.' },
  ],

  untouched: ['Checkout', 'Login'],
  note: 'Payments code changes in one place. Tested with the payment provider’s test mode, so no real money moves.',
  check: 'bun run check',
  details:
    'R1. A refund is paid once. Each one has a key that the payment provider knows, so a second try changes nothing.\n\nR2. Staff can refuse a refund, and then no money moves.',
};

// What each task's agent said when it was done, by its place in the spec.
export const DID: Record<number, { summary: string; works?: string }> = {
  1: { summary: 'Paid orders show the button under the items.' },
  2: { summary: 'The button is gone after 30 days. The tests cover day 30 and day 31.' },
  3: { summary: 'The button opens the form of its order.', works: 'Shows on paid orders up to 30 days old.' },
  4: { summary: 'Items can be ticked one by one or all at once.', works: 'Pick items.' },
  5: { summary: 'The form takes a reason and sends the refund to staff.', works: 'Pick a reason and send.' },
  6: {
    summary: 'The form says what is missing, and keeps the text when sending fails.',
    works: 'See what is wrong next to the field.',
  },
  7: {
    summary: 'A refund goes back to the same card in test mode. A second try with the same key pays nothing.',
    works: 'Money goes back in test mode.',
  },
  8: { summary: 'The page lists the refunds that wait, oldest first.' },
  9: {
    summary: 'Approve pays the money back once, and Refuse closes the refund.',
    works: 'Approve or refuse a refund.',
  },
  10: { summary: 'Staff can write a note with each answer.', works: 'Add a note for the customer.' },
  11: { summary: 'The email says the amount and when it arrives.', works: 'The text is ready.' },
  12: { summary: 'One test email arrived with the right amount.', works: 'Get an email when the money is sent.' },
  13: { summary: 'The button says Send, and the error says that what you wrote is still here.' },
  14: { summary: 'Each refund in the list shows its day.', works: 'See how long a refund has waited.' },
};

export const SHIPPING: BuildNeeds = {
  text: 'Pay back the shipping cost when only some items are returned?',
  example: 'The plan doesn’t say. Example: order of 329 kr with 49 kr shipping, one item of 80 kr comes back.',
  answers: [
    { text: 'Items only', result: 'Customer gets 80 kr. I would pick this.' },
    { text: 'Items and shipping', result: 'Customer gets 129 kr.' },
  ],
};
export const PASSWORD: BuildNeeds = {
  text: 'What is the password of the shop’s mail account?',
  example: 'The mail setup has a user name and no password, so no email can be sent.',
};

export const REVIEW: StepOut = {
  checked: 'All tests pass. A refund pays once, also when Approve is pressed twice.',
  unchecked: ['A refund to a real card'],
  findings: [],
};
const near = (state: 'filled' | 'failed', x: number, y: number, text: string) => ({ state, x, y, text });
export const DIFFERENCES = [
  near('filled', 9.4, 59, 'The button says Submit, and the drawing says Send.'),
  near('filled', 40, 48, 'The reason box sits right under its label, without the space of the drawing.'),
  near('failed', 17, 57, 'The error does not say that what you wrote is still here.'),
];
export const RECAP: StepOut = {
  parts: [
    {
      id: 'button',
      now: 'Customers can ask for a refund on their own order.',
      try: 'Open any paid order from the last 30 days.',
    },
    { id: 'form', now: 'One item or the whole order.', try: 'Press Ask refund on order 1042.' },
    {
      id: 'list',
      now: 'Staff approve or refuse, with a note.',
      try: '3 test refunds are waiting in the list.',
    },
    {
      id: 'email',
      now: 'The text is ready. No email has been sent, because the mail password is missing.',
    },
  ],
  left: [
    { task: 12, title: 'Add the mail password', detail: 'Then one test email is sent and the last task is done.' },
  ],
  unchecked: ['A refund to a real card'],
};

// What the searches of a night found: something small that is built, and a new screen that is only planned.
export const LOOK_FOR = 'Try the refunds as a customer and as staff, and fix what is awkward.';
export const FOUND_SMALL: Found = {
  name: 'Show the day in the refund list',
  notice: 'Staff see how long a refund has waited.',
  why: 'The list is sorted by age and only shows a time',
  what: 'Add the day to each row of the list.',
  files: ['src/staff/day.ts'],
  screens: [],
  done: 'A refund from yesterday shows its day.',
};
export const FOUND_PLAN = {
  name: 'Reasons in one report',
  notice: 'Staff see why customers return things.',
  why: 'The reasons are saved, and no page shows them',
  plan: 'refund-reasons',
};
export const REPORT_PLAN = {
  ...PLAN,
  slug: FOUND_PLAN.plan,
  title: FOUND_PLAN.name,
  goal: 'Staff see why customers return things.',
  story: [],
  parts: [
    {
      id: 'report',
      name: FOUND_PLAN.name,
      notice: FOUND_PLAN.notice,
      screens: [],
      tasks: [
        task(
          'count',
          'Count the reasons',
          ['src/staff/reasons.ts'],
          'Count the refunds by reason.',
          'Five test refunds give the right counts.',
        ),
      ],
      proof: 'Five test refunds give the right counts.',
    },
  ],
  decisions: [],
  untouched: [],
  note: undefined,
  details: 'R1. The report counts every refund once.',
};

// A second build of the running chat, from a spec without a plan or a drawing.
export const TERMS = {
  title: 'terms-page',
  path: '.mekk/specs/terms-page.md',
  text: `# Terms page
Goal: the terms say how refunds work.
Final check: \`bun run check\`

## Tasks
- [ ] Write the text about refunds
  Files: \`src/pages/terms.md\`
- [ ] Link to it from the footer
  Files: \`src/layout/footer.tsx\`
- [ ] Test that every footer link opens
  Files: \`src/layout/footer.test.ts\`
`,
  did: {
    1: { summary: 'The terms say that a refund can be asked for within 30 days.', works: 'Read the terms.' },
    2: { summary: 'The footer links to the terms on every page.', works: 'Open the terms from the footer.' },
    3: { summary: 'A test opens each footer link.' },
  } as typeof DID,
};

// The conversations, each line with the minutes before now it was said. "me" is you.
type Line = [ago: number, who: 'me' | 'agent', text: string];
const ASKED = 'Customers should be able to ask for a refund themselves';
const READY =
  'The plan is ready: 4 features, 12 tasks. I decided two things for you, and the plan says why.\n\nThe riskiest part is sending the money. That task is built first in its part and tested alone.';
const PHONE: [string, string] = [
  'Is the form usable on a phone?',
  'Yes. I opened it at phone width: the item list scrolls and Send stays visible. Long item names are cut after two lines.',
];
const QUIET: [string, string] = [
  'Make the button less loud',
  'That is a new small task in part 1, with a grey button. Shall I add it?',
];
export const TALKS: Record<'plan' | 'running' | 'question' | 'done' | 'night', Line[]> = {
  night: [
    [390, 'me', ASKED],
    [380, 'agent', READY],
  ],
  plan: [
    [14, 'me', ASKED],
    [6, 'agent', READY],
  ],
  running: [
    [62, 'me', ASKED],
    [52, 'agent', READY],
    [8, 'me', PHONE[0]],
    [7, 'agent', PHONE[1]],
    [3, 'me', QUIET[0]],
    [2, 'agent', QUIET[1]],
  ],
  question: [
    [66, 'me', ASKED],
    [56, 'agent', READY],
    [12, 'me', PHONE[0]],
    [11, 'agent', PHONE[1]],
    [7, 'me', QUIET[0]],
    [6, 'agent', QUIET[1]],
  ],
  done: [
    [216, 'me', ASKED],
    [206, 'agent', READY],
    [
      4,
      'agent',
      'You can use it now, apart from the email. Add the mail password and I send one test email to finish.\n\nI would look at the staff list first, because it moves money.',
    ],
  ],
};
export const talkEvents = (id: string, lines: Line[], now: number): ChatEvent[] =>
  lines.map(([ago, who, text], i) => {
    const at = now - ago * 60_000;
    const base = { id: `${id}-talk${i}`, text, at };
    return who === 'me' ? { ...base, kind: 'user' } : { ...base, kind: 'assistant', streaming: false };
  });
