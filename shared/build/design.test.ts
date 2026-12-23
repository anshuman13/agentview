import { describe, expect, it } from 'bun:test';
import screenCases from '../fixtures/design-screens.json';
import { each } from '../testEach';
import { designMeta, sentBackTask, parseVersionFile, screenRef, versionFile, type DesignScreen } from './design';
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

each('parseVersionFile', screenCases.files, (c) => {
  expect(parseVersionFile(c.file)).toEqual(c.version);
  if (c.version) expect(versionFile(c.version.id, c.version.version)).toBe(c.file);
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

describe('a screen that goes back', () => {
  it('is one task, whatever its texts hold', () => {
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
    expect(specDesign('# A\nDesign: .mekk/designs/memory-page\n')).toBe('memory-page');
    expect(specDesign('**Design:** `.mekk/designs/memory-page/`')).toBe('memory-page');
    expect(specDesign('## Design\n```\nDesign: .mekk/designs/memory-page\n```')).toBeNull();
    expect(specDesign('Design: .mekk/designs/../../x')).toBeNull();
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
    const added = withDesign(spec, '.mekk/designs/a');
    expect(added).toStartWith('# A\nFinal check: `x`\nDesign: .mekk/designs/a\n\n## Tasks');
    expect(withDesign(added, '.mekk/designs/b')).toBe(added);
  });

  it('asks the first task on a small change for a picture from before', () => {
    const text =
      '# A\n\n## Tasks\n- [x] One\n  Screens: Hub (small)\n- [ ] Two\n  Screens: Hub (small), Usage (small)\n';
    const small = (id: string, name: string) => ({ ...memory, id, name, change: 'small' as const });
    const before = { dir: '/p/.mekk/designs/a', screens: [small('hub', 'Hub'), small('usage', 'Usage')] };
    const part = taskPart({ path: 'a.md', text }, { path: 'a.notes.md', text: '' }, [], 2, [], before);
    expect(part).toContain('- Usage: /p/.mekk/designs/a/usage.before.light.png and /p/');
    expect(part).not.toContain('hub.before');
  });

  it("puts the approved file in the task's own part", () => {
    const text = `# A
Design: .mekk/designs/memory-page

## Tasks
- [ ] Page (R1)
  Screens: Memory (design v3), Hub (small)
- [ ] Sync (R2)
`;
    const part = (n: number) =>
      taskPart({ path: 'a.md', text }, { path: 'a.notes.md', text: '' }, [], n, [memory, phone]);
    expect(part(1)).toContain('- Memory: .mekk/designs/memory-page/memory.v3.html');
    expect(part(2)).not.toContain('## Approved design');
  });
});
