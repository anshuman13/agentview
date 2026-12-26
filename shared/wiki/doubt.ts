// What a memory's `doubt` column holds, as JSON.
export type Doubt = {
  // Something newer speaks against it: when, and what a chat found, such as "it found the shop on port 4100".
  at?: number;
  found?: string;
  // When you last answered "Is this still true?".
  settled?: number;
  // The memories you kept beside it, though they disagree with it.
  beside?: string[];
  // The words before you changed them, and when you did.
  before?: { at: number; text: string };
};

// A memory you called still true is not asked about again for this long.
const ASKS_AGAIN = 90 * 86_400_000;

export function doubtOf(json: string | null | undefined): Doubt {
  try {
    return (JSON.parse(json || '{}') as Doubt | null) ?? {};
  } catch {
    return {};
  }
}

// The column once a chat found something that speaks against the memory; null when it is asked about already or you
// answered not long ago.
export function doubted(json: string | null | undefined, found: string, now: number): string | null {
  const d = doubtOf(json);
  if (d.found || (d.settled && now - d.settled < ASKS_AGAIN)) return null;
  return JSON.stringify({
    ...(d.beside && { beside: d.beside }),
    ...(d.before && { before: d.before }),
    at: now,
    found,
  });
}
