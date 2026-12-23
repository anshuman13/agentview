// The screens of the design on the stub (design.ts) as the HTML an agent would draw: one file per version with the four
// states and both themes. `built` is the screen as it was built, which the pictures in fixtures/design were taken of:
//   bun scripts/stub/designPages.ts <folder>   writes those pages, one for each picture.
import path from 'node:path';
import { DESIGN_THEMES, type DesignState, builtFile, beforeFile, designMeta } from '../../shared/build/design';

export type Look = number | 'built' | 'before';

const CSS = `*{box-sizing:border-box;margin:0;padding:0}
html[data-theme=light]{--bg:#fefdfd;--side:#f7f7f5;--fill:#ededeb;--line:#00000017;--text:#1f1f1f;--soft:#6c6c6c;--main:#171717;--on:#fefdfd}
html[data-theme=dark]{--bg:#191919;--side:#1f1f1f;--fill:#2a2929;--line:#ffffff1a;--text:#fff;--soft:#bbb;--main:#fff;--on:#191919}
body{background:var(--bg);color:var(--text);font:14px/21px system-ui,sans-serif;min-height:100vh}
.app{display:grid;grid-template-columns:220px 1fr;min-height:100vh}.side{background:var(--side);border-right:1px solid var(--line);padding:16px 10px}
.side p{padding:6px 10px;border-radius:7px;display:flex;justify-content:space-between}.side .on{background:var(--fill);font-weight:500}.side small{padding:12px 10px 4px}
small{display:block;font-size:12px;line-height:18px;color:var(--soft)}main{padding:32px 40px;max-width:900px}h1{font-size:22px;line-height:30px;font-weight:600}
header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:24px}button{font:inherit;font-weight:500;height:32px;padding:0 14px;border-radius:8px;border:1px solid var(--line);background:none;color:inherit;white-space:nowrap}
.main{background:var(--main);color:var(--on);border:0}.find{height:34px;border-radius:8px;background:var(--fill);color:var(--soft);padding:7px 12px;margin-bottom:14px}
.list{border:1px solid var(--line);border-radius:10px}.row{display:flex;align-items:center;gap:8px;padding:12px 16px;min-height:62px}.row+.row{border-top:1px solid var(--line)}.row div{flex:1}.row b{font-weight:500;display:block}
.quiet button{visibility:hidden}.quiet .row:hover button{visibility:visible}.bar{height:10px;border-radius:5px;background:var(--fill)}
.note{border:1px dashed var(--line);border-radius:10px;padding:56px 24px;text-align:center}.note button{margin-top:14px}
.empty,.loading,.failed{display:none}html[data-state=empty] .filled,html[data-state=loading] .filled,html[data-state=failed] .filled{display:none}
html[data-state=empty] .empty,html[data-state=loading] .loading,html[data-state=failed] .failed{display:block}
.phone main{padding:20px 16px}.phone header{margin-bottom:16px}.phone .row{padding:12px}.phone .foot{position:fixed;left:16px;right:16px;bottom:24px}.phone .foot button{width:100%;height:46px}
.over{position:fixed;inset:0;background:#0006;display:grid;place-items:center}.box{width:420px;background:var(--bg);border-radius:14px;padding:24px}.box p{margin:8px 0 20px;color:var(--soft)}.box div{display:flex;gap:8px;justify-content:flex-end}`;

const MEMORIES = [
  ['Prefers small commits, one change each', 'Learned in Fix the login redirect, 3 days ago'],
  ['Tests run with bun run test, never bun test', 'Learned in Speed up the test run, last week'],
  ['Release notes are written in plain words', 'You added this, 12 December'],
  ['The staging server restarts at 06:00', 'Learned in Why did the import stop, 2 weeks ago'],
];

const row = ([title, from]: string[], actions: string) =>
  `<div class="row"><div><b>${title}</b><small>${from}</small></div>${actions}</div>`;
const rows = (list: string[][], actions = '') => list.map((r) => row(r, actions)).join('');
const LOADING = `<div class="list loading">${'<div class="row"><div><p class="bar" style="width:55%"></p><br><p class="bar" style="width:30%"></p></div></div>'.repeat(4)}</div>`;
const note = (state: string, title: string, text: string, button: string) =>
  `<div class="note ${state}"><b>${title}</b><small>${text}</small><button>${button}</button></div>`;
const EMPTY = note(
  'empty',
  'Nothing remembered yet',
  'Tell an agent how you like to work, or add a memory here.',
  'Add memory',
);
const FAILED = note(
  'failed',
  'Memories could not be loaded',
  'The hub did not answer. What you had is safe.',
  'Try again',
);

const side = (on: string) =>
  `<nav class="side"><small>Memory</small>${[
    ['Overview', '42'],
    ['Work', '18'],
    ['Home', '9'],
    ['Agents', '15'],
  ]
    .map(([name, n]) => `<p${name === on ? ' class="on"' : ''}>${name}<span>${n}</span></p>`)
    .join('')}<small>Projects</small><p>agentview</p><p>website</p></nav>`;

function memory(look: Look) {
  const buttons = '<button>Edit</button><button>Forget</button>';
  const list = `<div class="filled${look === 2 ? '' : ' quiet'}"><div class="find"${look === 'built' ? ' style="margin-bottom:2px"' : ''}>Find a memory</div><div class="list">${rows(MEMORIES, buttons)}</div></div>`;
  if (look === 1)
    return `<main><h1>Memory</h1><br><div class="filled">${rows(MEMORIES, `${buttons}<button>Move</button>`)}</div>${EMPTY}${LOADING}${FAILED}</main>`;
  const head = `<header${look === 'built' ? ' style="margin-bottom:4px"' : ''}><div><h1>Work</h1><small>What agents know about how you work</small></div><button class="main">${look === 'built' ? 'New memory' : 'Add memory'}</button></header>`;
  return `<div class="app">${side('Work')}<main>${head}${list}${EMPTY}${LOADING}${FAILED}</main></div>`;
}

const learned = () =>
  `<div class="app">${side('Agents')}<main><header><div><h1>What this chat learned</h1><small>3 memories from Fix the login redirect</small></div><button class="main">Keep all</button></header><div class="filled list">${rows(MEMORIES.slice(0, 3), '<button>Forget</button>')}</div></main></div>`;

const phone = (look: Look) =>
  `<div class="phone"><main><header><div><h1>Memory</h1><small>18 about work</small></div></header><div class="filled"><div class="find">Find a memory</div><div class="list">${rows(MEMORIES)}</div></div>${EMPTY}${LOADING}${FAILED}</main><div class="foot"${look === 'built' ? ' style="bottom:0"' : ''}><button class="main">Add memory</button></div></div>`;

const search = () =>
  `<div class="app">${side('Overview')}<main><header><div><h1>Search</h1><small>Chats, files and memories in one list</small></div></header><div class="find">login</div><div class="filled list">${rows(
    [
      ['Fix the login redirect', 'Chat, 3 days ago'],
      ['login.ts', 'File in agentview/src'],
      ['The session cookie is set after the password check', 'Memory about work'],
    ],
  )}</div>${note('empty', 'Nothing matches login', 'Try fewer words, or search one kind only.', 'Search everywhere')}${LOADING}${note('failed', 'The search stopped', 'The index is being built again.', 'Try again')}</main></div>`;

const hub = (extra = '') =>
  `<div class="app"><nav class="side"><small>Hub</small><p class="on">Today</p><p>Tasks<span>7</span></p>${extra}<p>Meetings<span>2</span></p><p>Library</p></nav><main><header><div><h1>Today</h1><small>Tuesday 22 December</small></div><button class="main">Add task</button></header><div class="list">${rows(
    [
      ['Send the travel receipts', 'Due today'],
      ['Read the release notes', 'Tomorrow'],
    ],
  )}</div></main></div>`;

const undo = () =>
  `${memory(3)}<div class="over"><div class="box"><h1>Forget this memory?</h1><p>Agents stop using it at once. You can bring it back for 30 days.</p><div><button>Cancel</button><button class="main">Forget</button></div></div></div>`;

const SCREENS: Record<string, (look: Look) => string> = {
  memory,
  learned,
  'memory-phone': phone,
  search,
  sidebar: (look) => hub(look === 'before' ? '' : '<p>Memory<span>42</span></p>'),
  'undo-dialog': undo,
  hub: () => hub(),
};
// The states that cannot occur.
const WITHOUT: Record<string, string> = {
  learned: 'empty, loading, failed',
  sidebar: 'empty, loading, failed',
  'undo-dialog': 'empty, loading, failed',
};
const SUMMARY: Record<string, string[]> = {
  memory: [
    'One page with a list of memories.',
    'Own side list, a line under the title and one main button.',
    'Row buttons show only on the row you point at.',
    'The notes on the last version are done.',
  ],
  learned: ['The memories of one chat, with one button to keep them all.'],
  'memory-phone': ['The list fills the screen, with the button at the bottom.', 'A wider button.'],
  search: ['Chats, files and memories share one list.'],
};

export function designPage(id: string, look: Look, state: DesignState = 'filled', theme = 'light') {
  const summary = (typeof look === 'number' && (SUMMARY[id]?.[look - 1] ?? SUMMARY.memory.at(-1))) || '';
  const metas = `<meta name="design-summary" content="${summary}">${WITHOUT[id] ? `<meta name="design-without" content="${WITHOUT[id]}">` : ''}`;
  return `<!doctype html><html data-state="${state}" data-theme="${theme}"><head><meta charset="utf-8">${metas}<style>${CSS}</style></head><body>${SCREENS[id](look)}</body></html>\n`;
}

// The pictures of the built screens, of one from before the build, and of the screen the design should look like.
export function pictures() {
  const states = (id: string) => designMeta(designPage(id, 'built')).states;
  const built = ['memory', 'learned', 'memory-phone', 'sidebar', 'undo-dialog'].flatMap((id) =>
    states(id).flatMap((state) =>
      DESIGN_THEMES.map((theme) => ({ id, look: 'built' as Look, state, theme, file: builtFile(id, state, theme) })),
    ),
  );
  const before = DESIGN_THEMES.map((theme) => ({
    id: 'sidebar',
    look: 'before' as Look,
    state: 'filled' as DesignState,
    theme,
    file: beforeFile('sidebar', theme),
  }));
  return {
    built,
    before,
    hub: { id: 'hub', look: 1, state: 'filled' as DesignState, theme: 'dark', file: 'hub.png' },
  };
}

if (import.meta.main) {
  const { built, before, hub: reference } = pictures();
  for (const p of [...built, ...before, reference])
    await Bun.write(path.join(process.argv[2], `${p.file}.html`), designPage(p.id, p.look, p.state, p.theme));
}
