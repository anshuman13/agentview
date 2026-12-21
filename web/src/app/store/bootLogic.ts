// What a new server boot does to the page: a page with unsaved editor text offers a reload instead of losing the text.
export function bootAction({ changed, dirty }: { changed: boolean; dirty: boolean }) {
  if (!changed) return 'none';
  return dirty ? 'notice' : 'reload';
}
