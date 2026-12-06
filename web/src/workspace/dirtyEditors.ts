// How many code panes hold unsaved text; a server restart does not reload the page over them.
let count = 0;

export const editorsDirty = () => count > 0;

export function markDirty() {
  count++;
  return () => {
    count--;
  };
}
