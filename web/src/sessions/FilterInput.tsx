import { TextField } from '../ui';

export function FilterInput({ value, set }: { value: string; set: (v: string) => void }) {
  return <TextField bare look="dl" placeholder="Search repos and chats" value={value} onChange={(e) => set(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && set('')} />;
}
