import type { RefObject } from 'react';
import { Icon } from '../../ui/Icon';
import { Listbox, Pressable, Row as UiRow } from '../../ui';
import { Hl } from '../../ui/util';
import { itemKey, type Command, type PaletteEntry, type PaletteItem } from './paletteLogic';
import { queryTitle } from '../../codex/tasks/TaskSearch';
import { itemMeta } from './paletteActions';
import { keyText } from '../shell/keys';

export type Entry = PaletteEntry;

const entryGroup = (e: Entry, blank: boolean) => {
  if ('all' in e) return '';
  if ('query' in e) return 'Recent searches';
  if ('item' in e) return blank ? 'Recently opened' : 'Items';
  return e.row.cmd.pinned && blank ? 'pinned chats' : e.row.recent ? 'recently used' : 'other commands';
};

type Props = { list: RefObject<HTMLUListElement | null>; entries: Entry[]; idx: number; blank: boolean; q: string; run: (cmd: Command) => void; runItem: (i: PaletteItem) => void; runAll: () => void; fill: (query: string) => void; clear: () => void };

export function PaletteEntries({ list, entries, idx, blank, q, run, runItem, runAll, fill, clear }: Props) {
  return (
    <Listbox ref={list}>
      {entries.map((e, i) => {
        const label = entryGroup(e, blank);
        const group = label !== (entries[i - 1] ? entryGroup(entries[i - 1], blank) : 'other commands') ? label : '';
        const active = { role: 'option', 'aria-selected': i === idx, className: i === idx ? 'active' : '' } as const;
        if ('all' in e) {
          return (
            <li key="see-all" {...active} className={`${active.className} palette-item`} onClick={runAll}>
              <UiRow plain title={`See all ${e.all} results`} meta={`"${q.trim()}"`} trailing={<Icon name="chevron-right" />} />
            </li>
          );
        }
        if ('query' in e) {
          return (
            <li key={`query:${e.query}`} {...active} className={`${active.className} palette-item`} onClick={() => fill(e.query)}>
              <UiRow plain leading={<Icon name="history" />} title={queryTitle(e.query)} lines={1} trailing={group && <><span className="palette-group">{group}</span><Pressable className="palette-clear" tabIndex={-1} onMouseDown={(ev) => ev.preventDefault()} onClick={(ev) => { ev.stopPropagation(); clear(); }}>Clear</Pressable></>} />
            </li>
          );
        }
        if ('item' in e) {
          const { item, hits, snip } = e.item;
          const extra = item.said ?? snip;
          return (
            <li key={itemKey(item)} {...active} className={`${active.className} palette-item`} onClick={() => runItem(item)}>
              <UiRow plain title={<Hl text={item.title} hits={hits} />} meta={extra ? <>{itemMeta(item)} · <Hl text={extra.text} hits={extra.hits} /></> : itemMeta(item)} trailing={group && <span className="palette-group">{group}</span>} />
            </li>
          );
        }
        const r = e.row;
        return (
          <li key={r.cmd.id} {...active} onClick={() => run(r.cmd)}>
            <span className="palette-label"><Hl text={r.cmd.label} hits={r.hits} /></span>
            {r.cmd.key && <span className="palette-key">{keyText(r.cmd.key)}</span>}
            {group && <span className="palette-group">{group}</span>}
          </li>
        );
      })}
    </Listbox>
  );
}
