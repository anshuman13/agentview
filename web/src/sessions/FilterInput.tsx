import { TextField } from '../ui';

export function FilterInput({ value, set }: { value: string; set: (v: string) => void }) {
  return (
    <TextField
      bare
      className="ui-text"
      aria-label="Search repos and chats"
      placeholder="Search"
      value={value}
      onChange={(e) => set(e.target.value)}
      onKeyDown={(e) => e.key === 'Escape' && set('')}
    />
  );
}
