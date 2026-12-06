import { createContext, useContext, type ComponentProps } from 'react';
import { SettingsRow } from '../../../ui';

// The Settings search: every group renders inside a Search with its name; a Setting that does not match the query
// renders nothing, so a group with no hit is empty and its section hides.
const Search = createContext({ query: '', group: '' });
export const SettingsSearch = Search.Provider;
export const useSettingsSearch = () => useContext(Search);

// Every word of the query is in the group name, the label or the hint.
export function settingMatches(query: string, ...texts: unknown[]) {
  const hay = texts
    .filter((t) => typeof t === 'string')
    .join(' ')
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

export function Setting(props: ComponentProps<typeof SettingsRow>) {
  const { query, group } = useSettingsSearch();
  if (query && !settingMatches(query, group, props.label, props.hint)) return null;
  return <SettingsRow {...props} />;
}
