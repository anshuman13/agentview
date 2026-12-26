export const PREFERENCE_CHARS = 6000;

export type Preference = {
  id: string;
  profile?: string | null;
  state?: string | null;
  page_id?: string | null;
  superseded_by?: string | null;
  contested?: string | null;
  text?: string | null;
  at?: number | null;
  pinned?: number | null;
  deleted?: boolean | number;
};

export const preferenceLine = (text: string) => `- ${text.replace(/\s+/g, ' ').trim()}`;

// The profile's live, current, uncontested Memory claims, pinned first, then newest.
export const heldPreferences = <T extends Preference>(facts: T[], profile: string): T[] =>
  facts
    .filter(
      (f) =>
        !f.deleted &&
        f.profile === profile &&
        (f.state ?? 'live') === 'live' &&
        !f.page_id &&
        !f.superseded_by &&
        !f.contested &&
        typeof f.text === 'string',
    )
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.at ?? 0) - (a.at ?? 0));

// The Memory claims chats get, up to PREFERENCE_CHARS characters. A claim that does not fit is skipped; `left` counts those.
export function givenPreferences<T extends Preference>(facts: T[], profile: string) {
  const all = heldPreferences(facts, profile);
  let chars = 0;
  const given = all.filter((f) => {
    const length = preferenceLine(f.text as string).length;
    if (chars + length > PREFERENCE_CHARS) return false;
    chars += length;
    return true;
  });
  return { given, left: all.length - given.length };
}
