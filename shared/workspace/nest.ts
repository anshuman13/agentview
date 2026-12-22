// Nest under: a chat the user placed under another chat's row, keyed by the child's session id.
export type Nests = Record<string, string>;

// True when nesting child under parent would loop: parent is child or sits under it.
export function nestLoops(nests: Nests, child: string, parent: string) {
  for (let at: string | undefined = parent, n = 0; at && n < 100; at = nests[at], n++) if (at === child) return true;
  return false;
}
