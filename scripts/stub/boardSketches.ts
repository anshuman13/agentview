// The sketches of the Board on the stub: the designs a task can link, and those that the cards of hubRows.ts link.
import type { CardSketch, LinkableSketch } from '../../shared/board/sketch';
import { designPage } from './designPages';

const HOUR = 3_600_000;
const start = Date.now();
const DESIGNS = [
  { slug: 'new-search', screen: 'search', name: 'Search', title: 'One search for everything', versions: 3 },
  { slug: 'memory-page', screen: 'memory', name: 'Memory', title: 'A page for the memories', versions: 4 },
  { slug: 'memory-page', screen: 'learned', name: 'What was learned', title: 'A page for the memories', versions: 1 },
  { slug: 'memory-page', screen: 'memory-phone', name: 'Memory', title: 'A page for the memories', versions: 2 },
];

const app = (screen: string) => (screen.endsWith('-phone') ? 'phone' : 'desktop');
const at = (d: (typeof DESIGNS)[number], version: number) =>
  start - (DESIGNS.indexOf(d) * 24 + (d.versions - version) * 2 + 1) * HOUR;
const find = (u: URL) =>
  DESIGNS.find((d) => d.slug === u.searchParams.get('slug') && d.screen === u.searchParams.get('screen'));

export const linkable = (): LinkableSketch[] =>
  DESIGNS.map((d) => ({ ...d, app: app(d.screen), version: d.versions, at: at(d, d.versions) }));

export function cardSketch(u: URL): CardSketch | null {
  const d = find(u);
  if (!d) return null;
  const versions = Array.from({ length: d.versions }, (_, i) => ({
    version: i + 1,
    at: at(d, i + 1),
    summary: '',
    states: [],
    file: `${d.screen}.v${i + 1}.html`,
  }));
  return { slug: d.slug, screen: d.screen, name: d.name, app: app(d.screen), versions, chat: 's1' };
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
