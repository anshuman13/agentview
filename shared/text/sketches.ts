import { MEKK_DIR, OLD_DIR } from '../workspace/mekk.js';

export const SKETCH_COMMAND = { name: 'sketch', description: 'Write a UI mockup as HTML' };

export const sketchPrompt = (what: string) =>
  `Write a UI mockup of ${what.trim() || 'the screen we are discussing in this chat'} as one self-contained file at .agentview/sketches/<short-kebab-name>.html. Inline CSS only: no <script>, no external URLs (images as inline SVG or data URIs). Define both themes as CSS variables under html[data-theme="light"] and html[data-theme="dark"]. The layout must work at 390px and 1280px wide. If the project has design tokens, match them. Reply with the path and one line on what it shows.`;

// Where sketches are written, newest folder first; the older ones stay readable.
export const SKETCH_DIRS = [`${MEKK_DIR}/sketches`, `${OLD_DIR}/sketches`, '.claude/sketches'];

export const sketchTitle = (name: string) => name.replace(/\.html$/, '');

export function sketchRename(input: string) {
  const title = sketchTitle(input.trim()).trim();
  return !title || title.startsWith('.') || /[/\\\0]/.test(title) ? null : `${title}.html`;
}
