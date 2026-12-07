import principles from '../../../../docs/design/principles.md?raw';
import voice from '../../../../docs/design/voice.md?raw';
import layout from '../../../../docs/design/layout.md?raw';
import hierarchy from '../../../../docs/design/hierarchy.md?raw';
import colourUsage from '../../../../docs/design/colour-usage.md?raw';
import iconography from '../../../../docs/design/iconography.md?raw';
import motionUsage from '../../../../docs/design/motion-usage.md?raw';
import accessibility from '../../../../docs/design/accessibility.md?raw';
import patterns from '../../../../docs/design/patterns.md?raw';
import templates from '../../../../docs/design/templates.md?raw';

// The Guidelines section of /design: one page per docs/design/<slug>.md, in nav order.
export type Guide = { slug: string; name: string; summary: string; source: string };

export const GUIDES: Guide[] = [
  {
    slug: 'principles',
    name: 'Principles',
    summary: 'Calm, content first, one accent, function first, say less, space not boxes',
    source: principles,
  },
  {
    slug: 'voice',
    name: 'Voice and tone',
    summary: 'Short labels, value as meta, status words, errors and confirms',
    source: voice,
  },
  {
    slug: 'layout',
    name: 'Layout and grid',
    summary: 'The workbench, page widths, spacing, density and folding',
    source: layout,
  },
  {
    slug: 'hierarchy',
    name: 'Hierarchy and typography',
    summary: 'Four sizes, two weights and which size where',
    source: hierarchy,
  },
  {
    slug: 'colour-usage',
    name: 'Colour usage',
    summary: 'Surfaces, list colours, the accent, status and hues',
    source: colourUsage,
  },
  {
    slug: 'iconography',
    name: 'Iconography',
    summary: 'Codicons and line icons, sizes and the action-to-icon table',
    source: iconography,
  },
  {
    slug: 'motion-usage',
    name: 'Motion',
    summary: 'One curve, two durations, what moves and reduced motion',
    source: motionUsage,
  },
  {
    slug: 'accessibility',
    name: 'Accessibility',
    summary: 'Contrast, focus, keyboard, labels and ARIA',
    source: accessibility,
  },
  {
    slug: 'patterns',
    name: 'Content patterns',
    summary: 'Empty states, errors, loading, confirmations and undo',
    source: patterns,
  },
  { slug: 'templates', name: 'Page templates', summary: 'List, detail, settings and dialog pages', source: templates },
];

export const guideBySlug = (slug: string) => GUIDES.find((g) => g.slug === slug);

export type GuidePart = { kind: 'md'; text: string } | { kind: 'pair'; good: Example; bad: Example };
export type Example = { id: string } | { text: string };

const FENCE = /^```(do|dont)\n([\s\S]*?)^```\n?/gm;

const example = (body: string): Example => {
  const m = /^example:\s*(\S+)\s*$/m.exec(body.split('\n')[0]);
  return m ? { id: m[1] } : { text: body.trim() };
};

// Splits a guide into Markdown runs and Do / Don't pairs; a do block pairs with the dont block after it.
export function parseGuide(source: string): GuidePart[] {
  const body = source.replace(/^# .*\n+/, '');
  const parts: GuidePart[] = [];
  let at = 0;
  let good: Example | null = null;
  for (const m of body.matchAll(FENCE)) {
    const text = body.slice(at, m.index);
    at = (m.index ?? at) + m[0].length;
    if (text.trim()) parts.push({ kind: 'md', text });
    if (m[1] === 'do') good = example(m[2]);
    else if (good) {
      parts.push({ kind: 'pair', good, bad: example(m[2]) });
      good = null;
    }
  }
  const rest = body.slice(at);
  if (rest.trim()) parts.push({ kind: 'md', text: rest });
  return parts;
}

export const exampleIds = (source: string) =>
  [...source.matchAll(FENCE)].map((m) => example(m[2])).flatMap((e) => ('id' in e ? [e.id] : []));
