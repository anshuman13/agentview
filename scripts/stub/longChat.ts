// The chats of the walks "come back to three chats" and "read a long one", which the stub has with STUB_LARGE=1.
import type { ChatEvent } from '../../shared/protocol';

const MIN = 60_000;
const HOUR = 60 * MIN;

type Step = [tool: string, input: Record<string, unknown>, output: string, failed?: boolean];

function turn(id: string, at: number, prompt: string, steps: Step[], reply?: string): ChatEvent[] {
  const work = steps.flatMap(([name, input, text, isError = false], i): ChatEvent[] => {
    const call = `${id}-t${i}`;
    const when = at + (i + 1) * 5000;
    return [
      { id: call, kind: 'tool_use', name, input, summary: '', at: when },
      { id: `${call}r`, kind: 'tool_result', toolUseId: call, text, isError, at: when + 3000 },
    ];
  });
  const end = at + (steps.length + 1) * 5000;
  return [
    { id: `${id}-u`, kind: 'user', text: prompt, at },
    ...work,
    ...(reply ? [{ id: `${id}-a`, kind: 'assistant' as const, text: reply, streaming: false, at: end }] : []),
  ];
}

const edit = (file: string, from: string, to: string): Step => [
  'Edit',
  { file_path: `/repo/src/${file}`, old_string: from, new_string: to },
  `Updated src/${file}`,
];
const run = (command: string, description: string, output: string, failed = false): Step => [
  'Bash',
  { command, description },
  output,
  failed,
];

const TURNS = 1000;
// The word to look for in the middle, which no other message has.
const MIDDLE = 'The till in Tromso closes at 16:00 on Christmas Eve, so the export has to run after that.';

const replyOf = (i: number) => {
  const store = 1000 + i;
  if (i === TURNS / 2) return MIDDLE;
  if (i % 5 === 0)
    return `Store ${store} was skipped on the holiday. The export reads the opening hours per store:\n\n- store ${store} had no row for the day\n- the holiday table had one\n\n\`\`\`ts\nconst hours = await openingHours(store, day);\nif (!hours) return skip(store);\n\`\`\`\n\nIt now falls back to the holiday table, and says so in the log.`;
  if (i % 7 === 0)
    return `${'The counts match after the fix, for the shop and for the web orders that were picked up there. '.repeat(6)}\n\nStore ${store} is done.`;
  return `The warehouse has all rows for store ${store}. The counts match after the holiday fix.`;
};
// Every fourth turn did some work, and every fifth of those had a command that failed.
const stepsOf = (i: number): Step[] => {
  if (i % 4) return [];
  const failed = i % 20 === 0;
  return [
    edit(`stores/${1000 + i}.ts`, 'return null;', 'return holidays.get(day);'),
    run(
      `bun test src/stores/${1000 + i}.test.ts`,
      'Run the store tests',
      failed ? 'expected 24 rows, received 23' : ' 18 pass\n 0 fail',
      failed,
    ),
  ];
};

// 2000 messages with 500 steps between them, the last an hour ago.
function longEvents(): ChatEvent[] {
  const end = Date.now() - HOUR;
  return Array.from({ length: TURNS }, (_, i) =>
    turn(`l${i}`, end - (TURNS - i) * MIN, `Does store ${1000 + i} still drop rows?`, stepsOf(i), replyOf(i)),
  ).flat();
}

const finishedEvents = (): ChatEvent[] =>
  turn(
    'done',
    Date.now() - HOUR,
    'Retry a failed login once, and tell the user when it fails again',
    [
      ['Read', { file_path: '/repo/src/login.ts' }, 'export function login() {}'],
      edit('login.ts', 'return post(form);', 'return post(form).catch(() => post(form));'),
      run('bun test src/login.test.ts', 'Run the login tests', 'expected 2 calls, received 1', true),
      edit('login.test.ts', 'toBe(1)', 'toBe(2)'),
      run('bun test src/login.test.ts', 'Run the login tests', ' 19 pass\n 0 fail'),
    ],
    'A failed login is now tried once more after a second. When it fails again, the form says "Could not sign in, try again" and keeps the name.\n\n- A wrong password is not tried again.\n- The 19 login tests pass.\n\nNothing is committed yet.',
  );

const askingEvents = (): ChatEvent[] =>
  turn('asks', Date.now() - 50 * MIN, 'Give a running chat its own colour in the list', [
    ['Read', { file_path: '/repo/src/list.ts' }, 'export function list() {}'],
    ['Grep', { pattern: 'running', path: '/repo/src' }, 'src/list.ts'],
  ]);

// The chats a large stub has besides those of live.json, by id. The events are those the stub adds to while it streams.
export const LARGE_CHATS: Record<string, { sessionId: string; title: string; events: ChatEvent[] }> = {
  c2: { sessionId: 's2', title: 'Colour of a running chat', events: askingEvents() },
  c5: { sessionId: 's5', title: 'Check every store for missing rows', events: longEvents() },
  c8: { sessionId: 's8', title: 'Retry a failed login', events: finishedEvents() },
};
