import { Decoration, type DecorationSet, MatchDecorator, ViewPlugin } from '@codemirror/view';
import type { StateCommand } from '@codemirror/state';

const tab = Decoration.mark({ class: 'cm-highlightTab' });
const space = Decoration.mark({ class: 'cm-highlightSpace' });

// VS Code's "boundary": every tab and space except a single space between words.
const matcher = new MatchDecorator({
  regexp: /\t| (?= )|(?<= ) |^ | $/g,
  decoration: (m) => (m[0] === '\t' ? tab : space),
});

export const boundaryWhitespace = ViewPlugin.define(
  (view) => ({
    decorations: matcher.createDeco(view) as DecorationSet,
    update(u) {
      this.decorations = matcher.updateDeco(u, this.decorations);
    },
  }),
  { decorations: (v) => v.decorations },
);

// VS Code's Trim Trailing Whitespace (Cmd+K Cmd+X): drops the spaces and tabs at the end of every line.
export const trimTrailingWhitespace: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const changes = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    const trail = /[ \t]+$/.exec(line.text);
    if (trail) changes.push({ from: line.from + trail.index, to: line.to });
  }
  if (!changes.length) return false;
  dispatch(state.update({ changes, userEvent: 'delete.trim' }));
  return true;
};
