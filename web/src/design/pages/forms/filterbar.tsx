import { useState } from 'react';
import { FilterBar, joinFilters, splitFilters, Stack, TokenField } from '../../../ui';
import { Story } from '../../parts';

const FILTERS = [
  { key: 'due:today', label: 'Due today' },
  { key: 'due:overdue', label: 'Overdue' },
  { key: 'is:note', label: 'Notes' },
];
const KEYS = FILTERS.map((f) => f.key);

export default function FilterBarDemo() {
  const [type, setType] = useState('all');
  const [query, setQuery] = useState('invoice due:today');
  const { on, text } = splitFilters(query, KEYS);
  const toggle = (key: string) =>
    setQuery(joinFilters(on.includes(key) ? on.filter((k) => k !== key) : [...on, key], text));
  return (
    <>
      <Story label="type and chips">
        <FilterBar
          type={{
            label: 'Type',
            value: type,
            onChange: setType,
            options: [
              { value: 'all', label: 'All' },
              { value: 'tasks', label: 'Tasks' },
              { value: 'notes', label: 'Notes' },
            ],
          }}
          filters={FILTERS}
          on={on}
          onToggle={toggle}
        />
      </Story>
      <Story label="search with tokens">
        <Stack gap="8">
          <TokenField
            tokens={FILTERS.filter((f) => on.includes(f.key))}
            onRemove={(k) =>
              setQuery(
                joinFilters(
                  on.filter((x) => x !== k),
                  text,
                ),
              )
            }
            value={text}
            placeholder="Search"
            aria-label="Search"
            onChange={(e) => setQuery(joinFilters(on, e.target.value))}
          />
          <FilterBar filters={FILTERS} on={on} onToggle={toggle} />
        </Stack>
      </Story>
      <Story label="chips only">
        <FilterBar filters={FILTERS} on={['due:overdue']} />
      </Story>
    </>
  );
}
