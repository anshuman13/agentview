// The plan of the approved drawings, as an agent sends it: 4 parts, 12 tasks, two decisions.
const task = (id: string, name: string, more: object = {}) => ({
  id,
  name,
  what: `Build it.\n\nIt says ${name.toLowerCase()}.`,
  files: [`src/${id}.ts`],
  done: `the test of ${id} passes`,
  ...more,
});
const screen = (id: string, name: string, more: object = {}) => ({
  id,
  name,
  app: 'desktop',
  change: 'new',
  why: 'it is new',
  ...more,
});

export const refunds = () => ({
  slug: 'refunds',
  title: 'Refunds',
  goal: 'A customer gets money back without a mail to staff.',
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
      screens: [screen('order', 'Order page', { change: 'layout' })],
      tasks: [
        task('show', 'Show the button', { screens: ['order'] }),
        task('age', 'Hide it on old orders'),
        task('open', 'Open the form'),
      ],
      proof: 'An order of 31 days has no button.',
    },
    {
      id: 'form',
      name: 'Form to pick items and a reason',
      notice: 'They can return one item or the whole order.',
      screens: [screen('form', 'Refund form')],
      tasks: [
        task('items', 'Pick items', { screens: ['form'] }),
        task('reason', 'Pick a reason and send'),
        task('errors', 'Error messages', { after: ['items', 'reason'] }),
      ],
      proof: 'A refund of one item arrives in the list.',
    },
    {
      id: 'list',
      name: 'Refund list for staff',
      notice: 'Oldest first. Approve or refuse, with a note.',
      screens: [screen('list', 'Refund list')],
      tasks: [
        task('page', 'The list page', { screens: ['list'], after: ['money'] }),
        task('money', 'Send the money back', { first: true }),
        task('approve', 'Approve and refuse', { after: ['page'] }),
        task('notes', 'Notes on a refund', { after: ['page'] }),
      ],
      proof: 'A refund in test mode that arrives once, also when Approve is pressed twice.',
    },
    {
      id: 'email',
      name: 'Email when the money is sent',
      notice: 'Uses the mail setup the shop already has.',
      tasks: [task('text', 'Email text and layout'), task('send', 'Send it', { after: ['money', 'text'] })],
      proof: 'A test email arrives.',
    },
  ],
  decisions: [
    { id: 'age', what: 'They can ask for 30 days.', why: 'Your terms page says 30 days' },
    { id: 'who', what: 'Staff approves each refund.', why: 'A wrong refund cannot be taken back' },
  ],
  untouched: ['Checkout', 'Login'],
  note: 'Tested with the test mode of the payment provider, so no real money moves.',
  check: 'bun run check',
  details: 'The refund goes through `payments.ts`.\n\n- Money is in cents.',
});

// The same plan as chats wrote it before decisions: each one is a choice with options.
export const olderRefunds = () => {
  const { decisions: _, ...plan } = refunds();
  return {
    ...plan,
    choices: [
      {
        id: 'age',
        question: 'How late can they ask?',
        options: ['30 days', '14 days'],
        pick: '30 days',
        why: 'Your terms page says 30 days',
        shows: ['order'],
      },
      {
        id: 'who',
        question: 'Who approves?',
        options: ['Staff, always', 'Automatic under 500 kr'],
        pick: 'Staff, always',
        why: 'A wrong refund cannot be taken back',
      },
    ],
  };
};

export const smallTask = () => ({
  slug: 'grey-button',
  title: 'Grey button',
  goal: 'The button is less loud.',
  parts: [
    {
      id: 'button',
      name: 'Refund button',
      notice: 'It is grey.',
      screens: [screen('order', 'Order page', { change: 'small' })],
      tasks: [task('grey', 'Make the button grey', { screens: ['order'] })],
      proof: 'A picture of it.',
    },
  ],
  decisions: [],
  untouched: [],
  check: 'skip',
  details: 'Use the quiet colour.',
});

// What the agent took out of its drawings.
export const CUT = ['order', 'form', 'list'].map((screen) => ({ screen, out: 'The older refunds' }));
