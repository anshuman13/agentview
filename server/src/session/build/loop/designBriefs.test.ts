import { describe, expect, it } from 'bun:test';
import { screensPath, type DesignScreen } from '../../../../../shared/build/design.js';
import pathCases from '../../../../../shared/fixtures/design-path.json' with { type: 'json' };
import screenCases from '../../../../../shared/fixtures/design-screens.json' with { type: 'json' };
import { each } from '../../../../../shared/testEach.js';
import { buildSpecPrompt, buildStartPrompt, designedSpecPrompt } from './briefs.js';
import {
  approvedDesign,
  compareBrief,
  designPath,
  drawBrief,
  parseCompare,
  parseScreens,
  relistBrief,
  screensSlug,
} from './designBriefs.js';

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
it('knows the list the agent wrote by its path', () => {
  expect(screensSlug(`/repo/${screensPath('memory-page')}`)).toBe('memory-page');
  expect(screensSlug('.mekk/designs/a/b/screens.json')).toBeNull();
  expect(screensSlug('x.agentview/designs/a/screens.json')).toBeNull();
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
    expect(start).toContain('.mekk/designs/<slug>/screens.json');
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
      '.mekk/designs/memory-page/memory.v1.html: Memory, for the desktop app, 1280px wide',
      '.mekk/designs/memory-page/memory-phone.v1.html: Memory (phone), for the phone app, 390px wide',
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
    expect(brief).toContain('- .mekk/designs/memory-page/memory.v2.html: Memory');
    expect(brief).toContain('A complete redesign goes in .mekk/designs/memory-page/memory.v3.html.');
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
    expect(brief).toContain('- Memory: .mekk/designs/memory-page/memory.v3.html');
    expect(brief).toContain('"Design: .mekk/designs/memory-page"');
    expect(brief).toContain('Memory (design v3), Memory (phone) (design v1)');
    expect(brief.startsWith(approvedDesign('memory-page', approved))).toBe(true);
    expect(brief.endsWith(buildSpecPrompt('add a memory page'))).toBe(true);
  });

  it('compare every state in both themes and change no code', () => {
    const brief = compareBrief('memory-page', [{ screen: memory, version: 3, states: ['filled', 'empty'] }]);
    expect(brief).toContain('.mekk/designs/memory-page/memory.v3.html, states filled, empty');
    expect(brief).toContain('in light and in dark');
    expect(brief).toContain('AGENTS.md');
    expect(brief).toContain('.mekk/designs/memory-page/built, named <id>.<state>.<theme>.png');
    expect(brief).toContain('Write .mekk/designs/memory-page/compare.json');
    expect(brief).toContain('Change no code');
  });

  it('take only pictures of a screen without a design', () => {
    const brief = compareBrief('memory-page', [{ screen: memory, states: ['filled'] }]);
    expect(brief).toContain('no design, states filled');
    expect(brief).not.toContain('.v');
  });
});
