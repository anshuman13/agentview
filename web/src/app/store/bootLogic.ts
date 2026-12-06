// What a new server boot does to the page: the bundled desktop app never reloads for it (its UI does not change with
// the server), and a page with unsaved editor text offers a reload instead of losing the text.
export function bootAction({ changed, bundled, dirty }: { changed: boolean; bundled: boolean; dirty: boolean }) {
  if (!changed || bundled) return 'none';
  return dirty ? 'notice' : 'reload';
}
