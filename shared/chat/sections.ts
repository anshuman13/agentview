// Move to section: user-named sidebar sections, keyed by the chat's session id.
export type Sections = Record<string, string>;

export const sectionName = (name: string) => name.trim().replace(/\s+/g, ' ').slice(0, 60);
