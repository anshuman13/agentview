import { Decoration, type DecorationSet, MatchDecorator, ViewPlugin } from '@codemirror/view';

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
