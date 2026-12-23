import { describe, expect, it } from 'bun:test';
import { ALL_DONE } from './briefs.js';
import { endLine, readFindings, readScreens, recapText, type RunEnd } from './recap.js';
import { withFixes } from '../fixes.js';
import { addTasks, finalCheck } from '../../../../../shared/build/specTasks.js';

const spec = `Goal: x
Final check: \`bun run check\`

## Tasks
- [x] One
- [x] Two
- [~] Three (needs a key)
`;
const at = new Date(2026, 11, 22, 22, 0).getTime();
const end: RunEnd = {
  why: ALL_DONE,
  startedAt: at,
  now: at + (9 * 60 + 12) * 60_000,
  uncommitted: [],
  check: { result: 'passed', findings: [], fixes: 0 },
};

describe('finalCheck', () => {
  it('reads the command, skip, or nothing', () => {
    expect(finalCheck(spec)).toEqual({ command: 'bun run check' });
    expect(finalCheck('**Final check:** `make test`.')).toEqual({ command: 'make test' });
    expect(finalCheck('Final check: skip')).toEqual({ skip: true });
    expect(finalCheck('Final check: run all tests')).toEqual({});
    expect(finalCheck('```\nFinal check: `rm x`\n```\n- [ ] Final check, review')).toEqual({});
  });
});

it('new tasks go after the last one and its notes', () => {
  expect(addTasks('## Tasks\n- [x] One\n  a note\n\n## Later\ntext', ['Fix'])).toBe(
    '## Tasks\n- [x] One\n  a note\n- [ ] Fix\n\n## Later\ntext',
  );
});

it('reads findings once each, and none from prose', () => {
  const lines = 'Finding (serious): a.ts:1 loses the text\n- **Finding (minor)**: b.ts:2 slow';
  expect(readFindings(['No serious finding yet.', lines, lines])).toEqual([
    { text: 'a.ts:1 loses the text', serious: true },
    { text: 'b.ts:2 slow', serious: false },
  ]);
});

it('reads the screens the diff changes', () => {
  const lines =
    'Finding (minor): b.ts:2 slow\nScreen (new): Archive.\n- **Screen (layout)**: `Usage`\nNo Screen (new) else';
  expect(readScreens(['On it.', lines])).toEqual([
    { name: 'Archive', change: 'new' },
    { name: 'Usage', change: 'layout' },
  ]);
});

it('makes at most 3 tasks, the failed command first', () => {
  const four = ['a', 'b', 'c', 'd'].map((text) => ({ text, serious: true }));
  const { check, tasks } = withFixes('failed', four, 'bun test');
  expect(tasks).toEqual([
    'Fix from the final check: `bun test` fails',
    'Fix from the final check: a',
    'Fix from the final check: b',
  ]);
  expect(check.fixes).toBe(3);
  expect(check.findings.filter((f) => !f.task).map((f) => f.text)).toEqual(['c', 'd']);
});

describe('the recap', () => {
  it('sums the run up in one line', () => {
    expect(endLine(spec, end)).toBe('2 of 3 done, 1 skipped, checks passed');
    expect(endLine(`${spec}- [ ] Four`, { why: 'reached 06:00' })).toBe(
      'Reached 06:00: 2 of 4 done, 1 skipped, 1 not done, not checked',
    );
  });

  it('has every part, also with nothing to say', () => {
    const titles = (t: string) => [...t.matchAll(/^\*\*(.+)\*\*$/gm)].map((m) => m[1]).slice(1);
    const parts = ['Done', 'Skipped', 'Not answered', 'Check', 'Open findings', 'Uncommitted files', 'Time'];
    expect(titles(recapText('', { ...end, check: undefined }))).toEqual(parts);
    const full = recapText(spec, {
      ...end,
      proofs: [
        { task: 'One', commits: [{ hash: '1a2b3c4', subject: 'Add one' }] },
        { task: 'Two', commits: [], why: 'it only measures' },
      ],
      unanswered: [{ what: 'Fetch a page', task: 'One', at }],
      check: {
        result: 'passed',
        findings: [
          { text: 'solved', serious: true, task: 'Two' },
          { text: 'left', serious: false },
        ],
        fixes: 1,
        again: true,
      },
      uncommitted: ['left.txt'],
    });
    expect(titles(full)).toEqual(parts);
    for (const line of [
      '- One · `1a2b3c4`',
      '- Two · no commit: it only measures',
      '- Three: needs a key',
      '- Fetch a page (during: One)',
      '- `bun run check` passed',
      '- Minor: left',
      '- `left.txt`',
      '- 9 h 12 min, 22:00 to 07:12',
    ])
      expect(full).toContain(line);
    expect(full).not.toContain('solved');
  });
});
