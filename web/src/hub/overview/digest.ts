export type DigestGroup<R> = { outcome: string; label: string; rows: R[]; open: boolean };

const FOLDED_ROWS = 3;

export const visibleRows = <R>(g: DigestGroup<R>, all: boolean, capOpen = false) =>
  (g.open && !capOpen) || all ? g.rows : g.rows.slice(0, FOLDED_ROWS);
