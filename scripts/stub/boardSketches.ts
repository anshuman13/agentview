// The sketches of the Board on the stub: the designs a task can link, and those that the cards of hubRows.ts link. A
// change is drawn in three seconds, and one that starts with "fail" fails.
import type { CardSketch, LinkableSketch, SketchAct, SketchDrawing } from '../../shared/board/sketch';
import type { ServerMessage } from '../../shared/protocol';
import { designPage } from './designPages';

const HOUR = 3_600_000;
const DRAW_MS = 3000;
const start = Date.now();
type Design = {
  slug: string;
  screen: string;
  name: string;
  title: string;
  versions: number;
  drawing?: SketchDrawing;
};
const DESIGNS: Design[] = [
  { slug: 'new-search', screen: 'search', name: 'Search', title: 'One search for everything', versions: 3 },
  { slug: 'memory-page', screen: 'memory', name: 'Memory', title: 'A page for the memories', versions: 4 },
  { slug: 'memory-page', screen: 'learned', name: 'What was learned', title: 'A page for the memories', versions: 1 },
  { slug: 'memory-page', screen: 'memory-phone', name: 'Memory', title: 'A page for the memories', versions: 2 },
];

const app = (screen: string) => (screen.endsWith('-phone') ? 'phone' : 'desktop');
// A version keeps its time when the next one is drawn.
const at = (d: Design, version: number) => start - (DESIGNS.indexOf(d) * 24 + 20 - version) * HOUR;
const named = (slug: string | null, screen: string | null) =>
  DESIGNS.find((d) => d.slug === slug && d.screen === screen);
const find = (u: URL) => named(u.searchParams.get('slug'), u.searchParams.get('screen'));

export const linkable = (): LinkableSketch[] =>
  DESIGNS.filter((d) => d.versions).map((d) => {
    const { slug, screen, name, title, versions } = d;
    return { slug, screen, name, title, app: app(screen), version: versions, at: at(d, versions) };
  });

export function cardSketch(u: URL): CardSketch | null {
  const d = find(u);
  return d ? view(d) : null;
}

function view(d: Design): CardSketch {
  const versions = Array.from({ length: d.versions }, (_, i) => ({
    version: i + 1,
    at: at(d, i + 1),
    summary: '',
    states: [],
    file: `${d.screen}.v${i + 1}.html`,
  }));
  const { slug, screen, name, drawing } = d;
  return { slug, screen, name, app: app(screen), versions, chat: 's1', ...(drawing && { drawing }) };
}

type Send = (m: ServerMessage) => void;

function tell(d: Design, card: string, send: Send, state: 'drawing' | 'done' | 'failed', version = d.versions + 1) {
  send({ type: 'sketch', card, slug: d.slug, screen: d.screen, version, state });
}

function begin(d: Design, card: string, send: Send, ask: Pick<SketchDrawing, 'text' | 'notes'>) {
  d.drawing = { state: 'drawing', version: d.versions + 1, ...ask };
  tell(d, card, send, 'drawing');
}

function end(d: Design, card: string, send: Send) {
  const now = d.drawing;
  if (now?.state !== 'drawing') return;
  if (/^fail/i.test(now.text)) {
    d.drawing = { ...now, state: 'failed', why: 'The chat was stopped' };
    return tell(d, card, send, 'failed', now.version);
  }
  d.versions = now.version;
  d.drawing = undefined;
  tell(d, card, send, 'done', now.version);
  if (now.waiting === undefined) return;
  begin(d, card, send, { text: now.waiting, notes: [] });
  setTimeout(() => end(d, card, send), DRAW_MS);
}

function change(d: Design, card: string, send: Send, act: Extract<SketchAct, { op: 'change' }>) {
  const { text, notes = [] } = act;
  if (d.drawing?.state === 'drawing') {
    d.drawing.waiting = [d.drawing.waiting, text].filter(Boolean).join('\n');
    return;
  }
  // Retry works the second time.
  const again = !text && !notes.length;
  begin(d, card, send, { text: again ? 'Once more' : text, notes });
  setTimeout(() => end(d, card, send), DRAW_MS);
}

// POST /api/board/sketch.
export function sketchWrite(method: string, path: string, body: string, send: Send) {
  if (method !== 'POST' || path !== '/api/board/sketch') return null;
  const { card, ...act } = JSON.parse(body) as { card: string } & SketchAct;
  if (act.op === 'draw') {
    // designPages.ts draws only the screens it knows.
    const made: Design = {
      slug: `drawn-${DESIGNS.length}`,
      screen: 'memory',
      name: 'First sketch',
      title: act.text,
      versions: 0,
    };
    DESIGNS.push(made);
    change(made, card, send, { op: 'change', slug: made.slug, screen: made.screen, text: act.text });
    return { status: 200, body: view(made) };
  }
  const d = named(act.slug, act.screen);
  if (!d) return { status: 400, body: { error: 'This task has no such sketch' } };
  if (act.op === 'change') change(d, card, send, act);
  else d.versions += 1;
  return { status: 200, body: view(d) };
}

// What the sketch of the task about the new search does, until the next word: for pictures.
export function setSketch(state: string, send: Send) {
  const [d] = DESIGNS;
  const notes = [{ state: 'filled' as const, x: 60, y: 22, under: 'login', text: 'Keep the search field in view' }];
  const asked = { version: d.versions + 1, text: 'Group the results by kind', notes };
  if (state === 'drawing') d.drawing = { state, ...asked, waiting: 'Show how many there are' };
  else if (state === 'failed') d.drawing = { state, ...asked, why: 'The chat was stopped' };
  else if (state === 'done') d.drawing = undefined;
  else return false;
  tell(d, 'card-search', send, state);
  return true;
}

// A version of a design, the newest without a number.
export function sketchPage(u: URL) {
  const d = find(u);
  return d ? designPage(d.screen, Number(u.searchParams.get('version')) || d.versions) : null;
}

// Any image of a task. One that is added comes with its name, and gets a path.
export const taskImage = (u: URL) =>
  u.searchParams.has('name')
    ? Response.json({ path: '/tasks/till.png' })
    : new Response(Bun.file(`${import.meta.dir}/fixtures/design/hub.png`));
