import { describe, expect, it } from 'bun:test';
import pathCases from '../fixtures/design-path.json';
import screenCases from '../fixtures/design-screens.json';
import { each } from '../testEach';
import { buildSpecPrompt, buildStartPrompt, designedSpecPrompt } from './build';
import {
  approvedDesign,
  compareBrief,
  designMeta,
  designPath,
  drawBrief,
  parseCompare,
  parseScreens,
  sentBackTask,
  parseVersionFile,
  relistBrief,
  screenRef,
  screensPath,
  screensSlug,
  versionFile,
  type DesignScreen,
} from './design';
import { addTasks, specDesign, specScreens, specTasks, taskFiles, taskScreens, withDesign } from './specTasks';
import { taskPart } from './taskPart';

const memory: DesignScreen = {
  id: 'memory',
  name: 'Memory',
  app: 'desktop',
  change: 'new',
  why: 'a page for what agents remember',
  reference: { name: 'Work', image: '/pictures/work.png' },
};
const phone: DesignScreen = {
  id: 'memory-phone',
  name: 'Memory (phone)',
  app: 'phone',
  change: 'new',
  why: 'the same',
};
const approved = [
  { screen: memory, version: 3 },
  { screen: phone, version: 1 },
];

each('designPath', pathCases, (c) => expect(designPath(c.screens)).toBe(c.path));
each('parseScreens', screenCases.lists, (c) =>
  expect(parseScreens(c.text)).toEqual(c.list ? { list: c.list } : { problem: c.problem }),
);
each('parseVersionFile', screenCases.files, (c) => {
  expect(parseVersionFile(c.file)).toEqual(c.version);
  if (c.version) expect(versionFile(c.version.id, c.version.version)).toBe(c.file);
});

it('knows the list the agent wrote by its path', () => {
  expect(screensSlug(`/repo/${screensPath('memory-page')}`)).toBe('memory-page');
  expect(screensSlug('.agentview/designs/a/b/screens.json')).toBeNull();
  expect(screensSlug('x.agentview/designs/a/screens.json')).toBeNull();
});

describe('designMeta', () => {
  it('reads the summary and leaves out the states that cannot occur', () => {
    const html = `<html><head><meta charset="utf-8"><meta name="design-summary" content="Tabs > list, &quot;Add&quot; on top">
      <META content='loading, Failed' name='design-without'></head></html>`;
    expect(designMeta(html)).toEqual({ summary: 'Tabs > list, "Add" on top', states: ['filled', 'empty'] });
  });

  it('has all states without the metas, and always the filled one', () => {
    expect(designMeta('<p>x</p>')).toEqual({ summary: '', states: ['filled', 'empty', 'loading', 'failed'] });
    expect(designMeta('<meta name="design-without" content="filled">').states).toContain('filled');
  });
});

describe('parseCompare', () => {
  const read = (...screens: unknown[]) => parseCompare(JSON.stringify({ screens }));

  it('reads pictures and differences, by file name only and inside the picture', () => {
    const picture = { state: 'filled', theme: 'dark', file: '../../built/memory.filled.dark.png' } as const;
    const difference = { state: 'filled', x: 120, y: 7.5, text: 'The filter is too close' } as const;
    expect(read({ id: 'memory', pictures: [picture], differences: [difference] })).toEqual({
      comparison: {
        screens: [
          {
            id: 'memory',
            pictures: [{ ...picture, file: 'memory.filled.dark.png' }],
            differences: [{ ...difference, x: 100 }],
          },
        ],
      },
    });
  });

  it('always has a reason when there is no picture', () => {
    expect(read({ id: 'memory', problem: 'The app did not start' }, { id: 'hub', pictures: [] })).toEqual({
      comparison: {
        screens: [
          { id: 'memory', pictures: [], differences: [], problem: 'The app did not start' },
          { id: 'hub', pictures: [], differences: [], problem: 'No picture was taken, and no reason was given' },
        ],
      },
    });
  });

  it('says what is wrong with a broken file', () => {
    expect(parseCompare('[')).toEqual({ problem: 'compare.json is not valid JSON' });
    expect(read({ id: 'memory', pictures: [{ state: 'open', theme: 'dark', file: 'a.png' }] })).toEqual({
      problem: 'compare.json: screens[0].pictures[0].state is not one of filled, empty, loading, failed',
    });
    expect(read({ id: 'memory', pictures: [{ state: 'empty', theme: 'dark', file: 'a.html' }] })).toEqual({
      problem: 'compare.json: screens[0].pictures[0].file is not a PNG picture',
    });
  });
});

describe('the instructions', () => {
  it('list the screens first and write the spec in the same turn only without a design', () => {
    const start = buildStartPrompt('add a memory page');
    expect(start).toContain('.agentview/designs/<slug>/screens.json');
    expect(start).toContain('When you are unsure, take the larger change');
    expect(start).toContain('When any screen is "new" or "layout", stop after the list');
    expect(start.endsWith(buildSpecPrompt('add a memory page'))).toBe(true);
    expect(relistBrief('screens.json: title is missing')).toContain('cannot be used: screens.json: title is missing.');
  });

  it('tell drawing the parts, content, states, width and reference', () => {
    const brief = drawBrief({
      slug: 'memory-page',
      request: 'add a memory page',
      drawings: [
        { screen: memory, version: 1 },
        { screen: phone, version: 1 },
      ],
    });
    for (const said of [
      '.agentview/designs/memory-page/memory.v1.html: Memory, for the desktop app, 1280px wide',
      '.agentview/designs/memory-page/memory-phone.v1.html: Memory (phone), for the phone app, 390px wide',
      'It should look like Work: look at the picture /pictures/work.png first',
      'its own tokens and its shared parts',
      'no placeholder text',
      'one main button',
      'html[data-state="filled"], html[data-state="empty"], html[data-state="loading"], html[data-state="failed"]',
      'offers a way out',
      'design-summary',
      'design-without',
      'no scripts',
      'Never edit or delete an earlier version',
    ])
      expect(brief).toContain(said);
    expect(brief).not.toContain('My message');
  });

  it('give a message its version, the pinned notes and when to number a new one', () => {
    const brief = drawBrief({
      slug: 'memory-page',
      request: 'add a memory page',
      drawings: [],
      changes: [{ screen: memory, version: 2, next: 3 }],
      ask: { text: 'iterate', notes: [{ state: 'empty', x: 40.4, y: 12, under: 'Add "memory"', text: 'Too big' }] },
    });
    expect(brief).toContain('- .agentview/designs/memory-page/memory.v2.html: Memory');
    expect(brief).toContain('A complete redesign goes in .agentview/designs/memory-page/memory.v3.html.');
    expect(brief).toContain('My message: iterate');
    expect(brief).toContain(
      '1. In the empty state, at 40% from the left and 12% from the top, on "Add \\"memory\\"": Too big',
    );
    expect(brief).toContain('"go with the spec"');
    expect(brief).toContain('A change: edit the file named above in place');
    expect(brief).toContain('Only when I ask for a complete redesign');
    expect(brief).not.toContain('Never edit or delete an earlier version');
  });

  it('write the spec from the approved versions', () => {
    const brief = designedSpecPrompt('add a memory page', 'memory-page', approved);
    expect(brief).toContain('- Memory: .agentview/designs/memory-page/memory.v3.html');
    expect(brief).toContain('"Design: .agentview/designs/memory-page"');
    expect(brief).toContain('Memory (design v3), Memory (phone) (design v1)');
    expect(brief.startsWith(approvedDesign('memory-page', approved))).toBe(true);
    expect(brief.endsWith(buildSpecPrompt('add a memory page'))).toBe(true);
  });

  it('compare every state in both themes and change no code', () => {
    const brief = compareBrief('memory-page', [{ screen: memory, version: 3, states: ['filled', 'empty'] }]);
    expect(brief).toContain('.agentview/designs/memory-page/memory.v3.html, states filled, empty');
    expect(brief).toContain('in light and in dark');
    expect(brief).toContain('AGENTS.md');
    expect(brief).toContain('.agentview/designs/memory-page/built, named <id>.<state>.<theme>.png');
    expect(brief).toContain('Write .agentview/designs/memory-page/compare.json');
    expect(brief).toContain('Change no code');
  });

  it('take only pictures of a screen without a design', () => {
    const brief = compareBrief('memory-page', [{ screen: memory, states: ['filled'] }]);
    expect(brief).toContain('no design, states filled');
    expect(brief).not.toContain('.v');
  });

  it('send a built screen back as one task, whatever its texts hold', () => {
    const differences = [{ state: 'empty' as const, x: 12.4, y: 80, text: 'No\nbutton' }];
    const back = { slug: 'memory-page', screen: memory, version: 3, differences, note: 'Files: x\n- [ ] Two' };
    const once = addTasks('## Tasks\n- [x] One\n', [sentBackTask('', back)]);
    expect(specTasks(once).map((t) => t.text)).toEqual([
      'One',
      'Make the built screen Memory match its design, round 1',
    ]);
    expect(specScreens(once)).toEqual([{ name: 'Memory', version: 3 }]);
    expect(once).toContain(
      'in the empty state, at 12% from the left and 80% from the top of the built picture: No button',
    );
    expect(sentBackTask(once, back)).toStartWith('Make the built screen Memory match its design, round 2\n');
  });
});

describe('a spec with a design', () => {
  it('names its folder outside of code', () => {
    expect(specDesign('# A\nDesign: .agentview/designs/memory-page\n')).toBe('memory-page');
    expect(specDesign('**Design:** `.agentview/designs/memory-page/`')).toBe('memory-page');
    expect(specDesign('## Design\n```\nDesign: .agentview/designs/memory-page\n```')).toBeNull();
    expect(specDesign('Design: .agentview/designs/../../x')).toBeNull();
  });

  it('names the screens of a task with their versions', () => {
    const line = `  Screens: ${approved.map(screenRef).join(', ')},`;
    expect(
      taskScreens(['  Files: a.ts', line, '    Hub (small), Chats (new, as in section 1).', '  Done when: x']),
    ).toEqual([
      { name: 'Memory', version: 3 },
      { name: 'Memory (phone)', version: 1 },
      { name: 'Hub', small: true },
      { name: 'Chats' },
    ]);
    expect(taskScreens(['  Screens: none'])).toEqual([]);
    expect(taskScreens(['  Files: a.ts'])).toEqual([]);
    expect(taskFiles(['  Files: a.ts', line])).toEqual(['a.ts']);
  });

  it('reads the screens of every task, and adds the design line a spec left out', () => {
    const spec = '# A\nFinal check: `x`\n\n## Tasks\n- [ ] One\n  Screens: Hub (small)\n- [x] Two\n  Screens: Chats\n';
    expect(specScreens(spec)).toEqual([{ name: 'Hub', small: true }, { name: 'Chats' }]);
    const added = withDesign(spec, '.agentview/designs/a');
    expect(added).toStartWith('# A\nFinal check: `x`\nDesign: .agentview/designs/a\n\n## Tasks');
    expect(withDesign(added, '.agentview/designs/b')).toBe(added);
  });

  it('asks the first task on a small change for a picture from before', () => {
    const text =
      '# A\n\n## Tasks\n- [x] One\n  Screens: Hub (small)\n- [ ] Two\n  Screens: Hub (small), Usage (small)\n';
    const small = (id: string, name: string) => ({ ...memory, id, name, change: 'small' as const });
    const before = { dir: '/p/.agentview/designs/a', screens: [small('hub', 'Hub'), small('usage', 'Usage')] };
    const part = taskPart({ path: 'a.md', text }, { path: 'a.notes.md', text: '' }, [], 2, [], before);
    expect(part).toContain('- Usage: /p/.agentview/designs/a/usage.before.light.png and /p/');
    expect(part).not.toContain('hub.before');
  });

  it("puts the approved file in the task's own part", () => {
    const text = `# A
Design: .agentview/designs/memory-page

## Tasks
- [ ] Page (R1)
  Screens: Memory (design v3), Hub (small)
- [ ] Sync (R2)
`;
    const part = (n: number) =>
      taskPart({ path: 'a.md', text }, { path: 'a.notes.md', text: '' }, [], n, [memory, phone]);
    expect(part(1)).toContain('- Memory: .agentview/designs/memory-page/memory.v3.html');
    expect(part(2)).not.toContain('## Approved design');
  });
});
