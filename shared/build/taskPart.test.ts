import { describe, expect, it } from 'bun:test';
import { markAside } from './specTasks.js';
import { openTasks, startNow, taskPart, taskRefs, taskTexts } from './taskPart.js';

const spec = `# Shop

Goal: orders go out the same day.

## Requirements
- **R1, list.** Orders show newest first.
  More on R1.
- **R2, print.** A label prints.
- **R3, mail.** A mail goes out. Uses the label of R2.

### Added later (R4)
Refunds take one tap.

## Background
A long story.

## Rules
- Never print on the real printer.

## Tasks
- [x] List (R1)
- [ ] Label (R2)
  Done when: the print test passes.
- [~] Skipped (R1) (no printer)
- [ ] Mail and refunds (R3, R4), see \`shop-parts/mail.md\`
- [ ] Tidy (R9)
`;
const notes = `# Notes

## Task 1: list (R1), abc
- The list is in list.ts.
- Task 4: use the sort from here.
- Task 40 is something else.

## Task 2: label (R2), def
- Labels are A6.

## Task 9: other (R7), 123
- Newest note.
`;
const parts = [
  { path: 'shop-parts/mail.md', text: '# Mail\n\n**R3. Mail.** Send at noon.\n\n**R1. List.** Not this.\n' },
];
const part = (n: number) => taskPart({ path: 's.md', text: spec }, { path: 's.notes.md', text: notes }, parts, n);

describe("a task's own part of the spec", () => {
  it('reads the requirements a task names', () => {
    expect(taskRefs('Queue (C2, C4 to C6)')).toEqual(['C2', 'C4', 'C5', 'C6']);
    expect(taskRefs('Notes (A7, server and protocol; added 22 Dec 2026)')).toEqual(['A7']);
    expect(taskRefs('Finance (29 to 31, 38)')).toEqual(['29', '30', '31', '38']);
    expect(taskRefs('Groups (M14 data, M16 server)')).toEqual(['M14', 'M16']);
  });

  it('counts tasks set aside in the places', () => expect(openTasks(spec).map((t) => t.n)).toEqual([2, 4, 5]));

  it('keeps the goal, the rules, its own requirements and its indented lines', () => {
    const own = part(2);
    for (const s of ['Goal: orders', 'Never print', '**R2, print', 'Done when: the print test'])
      expect(own).toContain(s);
    for (const s of ['**R1, list', 'More on R1', 'Refunds', 'A long story', '**R3, mail']) expect(own).not.toContain(s);
  });

  it('takes a section by the id in its heading, and detail from a part file', () => {
    const own = part(4);
    expect(own).toContain('Refunds take one tap.');
    expect(own).toContain('Send at noon.');
    expect(own).not.toContain('Not this.');
  });

  it('takes notes that name the task or its requirements, and the newest', () => {
    expect(part(2)).toContain('Labels are A6.');
    expect(part(4)).toContain('use the sort from here');
    expect(part(4)).toContain('Newest note.');
    for (const s of ['The list is in', 'Task 40', 'Labels are A6']) expect(part(4)).not.toContain(s);
  });

  it('says which requirement it could not find', () => expect(part(5)).toContain('Not found by name: R9.'));

  it('keeps everything general when the task names no requirement', () => {
    const plain = taskPart(
      { path: 's.md', text: '# A\n\n## Background\nA story.\n\n- [ ] Do it\n' },
      { path: 'n', text: '' },
      [],
      1,
    );
    expect(plain).toContain('A story.');
  });
});

it('gives what each task does and how it is checked, for its page', () => {
  const text = `- [x] Menu
  Files: \`a.ts\`
  Screens: none
  What: Hold a chat to see it.
  It is left out with one Mac.
  - A list stays
  together
  Subtasks:
  1. **Hold** A long press opens it.
  2. **List** It names each Mac.
  Done when: both menus match
- [~] Skipped
- [ ] By hand
  Detail`;
  expect(taskTexts(text)).toEqual([
    {
      what: 'Hold a chat to see it.\n\nIt is left out with one Mac.\n- A list stays\ntogether',
      subtasks: [
        { name: 'Hold', what: 'A long press opens it.' },
        { name: 'List', what: 'It names each Mac.' },
      ],
      done: 'both menus match',
    },
    {},
    {},
  ]);
});

describe('tasks that share a file', () => {
  const list = (...files: string[]) =>
    openTasks(files.map((f, i) => `- [ ] T${i + 1}\n  ${f}\n  Done when: \`z.ts\` passes.\n`).join(''));
  const pairs = (...files: string[]) => list(...files).flatMap((t) => t.clashes.map((c) => `${t.n}-${c.n} ${c.file}`));

  it('are not offered together', () => {
    const open = list('Files: `a.ts`, `b.ts`.', 'Files: `b.ts` (`f`), `c.ts`.', 'Files: `d.ts`.', 'Files: `c.ts`.');
    expect(startNow(open, [], 3)).toEqual([1, 3, 4]);
    expect(startNow(open, [], 2)).toEqual([1, 3]);
    expect(startNow(open, [4], 3)).toEqual([1, 3]);
  });

  it('clash on a file in a named folder, and not on a name that only starts the same', () => {
    expect(pairs('Files: `app/chat`.', 'Files: new `app/chat/x.ts`.')).toEqual([
      '1-2 app/chat/x.ts',
      '2-1 app/chat/x.ts',
    ]);
    expect(pairs('Files: `app/chat/`.', 'Files: `app/chats/x.ts`.')).toEqual([]);
    expect(pairs('Files: src/a/*.ts', 'Files: ./src/a/b.ts and docs/x.md')).toEqual([
      '1-2 src/a/b.ts',
      '2-1 src/a/b.ts',
    ]);
  });

  it('leave out what stands in brackets and on other lines, and follow a wrapped line', () => {
    expect(pairs('Files: `a.ts` (`run`)', 'Files: `b.ts` (`run`)')).toEqual([]);
    expect(pairs('Files: `a.ts`,\n    `b.ts`', 'Files: `b.ts`')).toEqual(['1-2 b.ts', '2-1 b.ts']);
    expect(list('Screens: Home', 'Files: `b.ts`').map((t) => t.named)).toEqual([false, true]);
  });
});

it('a task is set aside at its place with the reason, and taken back', () => {
  const spec = '- [x] One\n- [ ] Two (R1) (in progress: build)\n  Files: `a.ts`\n- [ ] Three';
  const aside = markAside(spec, 2, 'waits: which (red\nor grey)?');
  expect(aside).toContain('- [x] One\n- [~] Two (R1) (waits: which red or grey ?)\n');
  expect(markAside(aside, 2, 'again')).toBe(aside);
  expect(markAside(aside, 2)).toContain('- [ ] Two (R1)\n  Files');
  expect(markAside(spec, 1, 'no')).toBe(spec);
});
