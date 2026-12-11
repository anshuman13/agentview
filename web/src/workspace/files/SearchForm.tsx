import { IconButton, TextField } from '../../ui';
import type { SearchOptions } from '../../../../shared/protocol';

export type SearchInput = Required<SearchOptions> & {
  q: string;
  replace: string;
  replacing: boolean;
  details: boolean;
};

export const EMPTY_SEARCH: SearchInput = {
  q: '',
  caseSensitive: false,
  wholeWord: false,
  regex: false,
  include: '',
  exclude: '',
  replace: '',
  replacing: false,
  details: false,
};

const TOGGLES = [
  { key: 'caseSensitive', icon: 'case-sensitive', label: 'Match Case' },
  { key: 'wholeWord', icon: 'whole-word', label: 'Match Whole Word' },
  { key: 'regex', icon: 'regex', label: 'Use Regular Expression' },
] as const;

function Field({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="cd-find-field ex-search-field">
      <TextField
        bare
        value={value}
        placeholder={label}
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !value) return;
          e.stopPropagation();
          onChange('');
        }}
      />
      {children}
    </div>
  );
}

// The Files pane's search: the query with Match Case, Whole Word and Regex, then on demand the replace text and the
// files to include and exclude, like VS Code's Search view.
export function SearchForm({ value: s, onChange }: { value: SearchInput; onChange: (s: SearchInput) => void }) {
  const set = (patch: Partial<SearchInput>) => onChange({ ...s, ...patch });
  return (
    <div className="ex-search-form" role="search" aria-label="Search in files">
      <IconButton
        icon={s.replacing ? 'chevron-down' : 'chevron-right'}
        label="Toggle Replace"
        toolbar
        className="ex-search-expand"
        aria-expanded={s.replacing}
        onClick={() => set({ replacing: !s.replacing })}
      />
      <div className="ex-search-rows">
        <Field label="Search" value={s.q} onChange={(q) => set({ q })}>
          {TOGGLES.map((t) => (
            <IconButton
              key={t.key}
              icon={t.icon}
              label={t.label}
              toolbar
              on={s[t.key]}
              onClick={() => set({ [t.key]: !s[t.key] })}
            />
          ))}
        </Field>
        {s.replacing && <Field label="Replace" value={s.replace} onChange={(replace) => set({ replace })} />}
        <div className="ex-search-details">
          <IconButton
            icon="ellipsis"
            label="Toggle Search Details"
            toolbar
            on={s.details}
            onClick={() => set({ details: !s.details })}
          />
        </div>
        {s.details && (
          <>
            <Field label="Files to include" value={s.include} onChange={(include) => set({ include })} />
            <Field label="Files to exclude" value={s.exclude} onChange={(exclude) => set({ exclude })} />
          </>
        )}
      </div>
    </div>
  );
}
