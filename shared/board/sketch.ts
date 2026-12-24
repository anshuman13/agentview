import type { DesignApp, DesignNote } from '../build/design.js';
import { KEBAB } from '../build/fields.js';
import type { BuildDesignVersion } from '../protocol.js';

// The sketches and images in a card's text, each on a line of its own, also in Android (codex/board/BoardSketch.kt) and
// the desktop app (hub/board/sketch.rs). Cases in shared/fixtures/board-sketch.json run on all sides.

// Every part keeps the text it was read from, so what the rule does not know comes back as it was.
export type TextPart =
  | { kind: 'text'; text: string }
  | { kind: 'sketch'; text: string; name: string; slug: string; screen: string }
  | { kind: 'image'; text: string; name: string; path: string };

// A screen that has a drawing in .mekk/designs/<slug>.
export type DrawnScreen = { slug: string; screen: string; name: string };

// GET /api/board/designs: a screen a card can link. title: its design's; version and at: its newest version.
export type LinkableSketch = DrawnScreen & { title: string; app: DesignApp; version: number; at: number };

// GET /api/board/sketch: a sketch the card links, with its versions, oldest first. chat: the first session of the chat
// that drew it. A sketch that is drawn for the first time has no versions yet.
export type CardSketch = DrawnScreen & {
  app: DesignApp;
  versions: BuildDesignVersion[];
  chat?: string;
  drawing?: SketchDrawing;
};

// The next version of a sketch while a chat draws it, or after that failed. text and notes: what you asked, which a
// failed one keeps for Retry. waiting: what you asked since, for the version after it. chat: the session that draws.
export type SketchDrawing = {
  state: 'drawing' | 'failed';
  version: number;
  text: string;
  notes: DesignNote[];
  waiting?: string;
  why?: string;
  chat?: string;
};

// POST /api/board/sketch with the id of the card. All answer with the CardSketch.
// change: draws the next version. version: the one on show, which the notes are pinned on. Without a text and notes it
// tries again what failed.
// newest: copies an older version as the next one.
// draw: a new design with version 1. The app puts its sketch line in the card's text.
export type SketchAct =
  | { op: 'change'; slug: string; screen: string; text: string; version?: number; notes?: DesignNote[] }
  | { op: 'newest'; slug: string; screen: string; version: number }
  | { op: 'draw'; text: string };

const SKETCH = new RegExp(`^!\\[([^\\[\\]]*)\\]\\(sketch:(${KEBAB})/(${KEBAB})\\)$`);
const IMAGE = /^!\[([^[\]]*)\]\((.+)\)$/;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const OLD = new RegExp(`^Drawing:[ \\t]*(.+?)[ \\t]+in[ \\t]+\\.mekk/designs/(${KEBAB})/?$`);

// A path may have brackets, "image (1).png", but only in pairs: else the line has more than one link.
function paired(path: string) {
  let depth = 0;
  for (const c of path) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (depth < 0) return false;
  }
  return depth === 0;
}

function readLine(text: string, screens: DrawnScreen[]): TextPart {
  const line = text.trim();
  const sketch = SKETCH.exec(line);
  if (sketch) return { kind: 'sketch', text, name: sketch[1], slug: sketch[2], screen: sketch[3] };
  const image = IMAGE.exec(line);
  if (image && !SCHEME.test(image[2]) && paired(image[2]))
    return { kind: 'image', text, name: image[1], path: image[2] };
  const old = OLD.exec(line);
  if (old) {
    const name = old[1].toLowerCase();
    const named = screens.filter((s) => s.slug === old[2] && (s.name.toLowerCase() === name || s.screen === name));
    if (named.length === 1) return { kind: 'sketch', text, name: named[0].name, slug: old[2], screen: named[0].screen };
  }
  return { kind: 'text', text };
}

export function readParts(text: string | null | undefined, screens: DrawnScreen[]): TextPart[] {
  const parts: TextPart[] = [];
  for (const line of (text ?? '').split('\n')) {
    const part = readLine(line, screens);
    const last = parts[parts.length - 1];
    if (part.kind === 'text' && last?.kind === 'text') last.text += `\n${line}`;
    else parts.push(part);
  }
  return parts;
}

export const writeParts = (parts: Pick<TextPart, 'text'>[]) => parts.map((p) => p.text).join('\n');

const label = (name: string) =>
  name
    .replace(/[\r\n]+/g, ' ')
    .replaceAll('[', '(')
    .replaceAll(']', ')')
    .trim();

export const sketchLine = (name: string, slug: string, screen: string) => `![${label(name)}](sketch:${slug}/${screen})`;
export const imageLine = (name: string, path: string) => `![${label(name)}](${path})`;
