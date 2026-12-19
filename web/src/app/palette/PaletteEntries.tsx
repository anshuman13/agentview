import type { ReactNode, RefObject } from 'react';
import { Icon } from '../../ui/Icon';
import { Listbox, OneLine, Pressable } from '../../ui';
import { Hl } from '../../ui/util';
import { itemKey, type Command, type PaletteEntry, type PaletteItem } from './paletteLogic';
import { queryTitle } from '../../hub/tasks/TaskSearch';
import { itemMeta } from './paletteActions';
import { keyText } from '../shell/workbench/keys';

const entryGroup = (e: PaletteEntry, blank: boolean) => {
  if ('all' in e) return '';
  if ('query' in e) return 'Recent searches';
  if ('item' in e) return blank ? 'Recently opened' : 'Items';
  return e.row.cmd.pinned && blank ? 'pinned chats' : e.row.recent ? 'recently used' : 'other commands';
};

type Props = {
  list: RefObject<HTMLUListElement | null>;
  entries: PaletteEntry[];
  idx: number;
  blank: boolean;
  q: string;
  run: (cmd: Command) => void;
  runItem: (i: PaletteItem) => void;
  runAll: () => void;
  fill: (query: string) => void;
  clear: () => void;
};

export function PaletteEntries({ list, entries, idx, blank, q, run, runItem, runAll, fill, clear }: Props) {
  return (
    <Listbox ref={list}>
      {entries.map((e, i) => {
        const label = entryGroup(e, blank);
        const group = label !== (entries[i - 1] ? entryGroup(entries[i - 1], blank) : 'other commands') ? label : '';
        const active = { role: 'option', 'aria-selected': i === idx, className: i === idx ? 'active' : '' } as const;
        if ('all' in e) {
          return (
            // biome-ignore lint/a11y/useKeyWithClickEvents: an option of the listbox its search field drives with arrows and Enter (aria-activedescendant)
            <li key="see-all" {...active} className={`${active.className} palette-item`} onClick={runAll}>
              <Line
                icon="search"
                label={`See all ${e.all} results`}
                desc={`"${q.trim()}"`}
                trail={<Icon name="chevron-right" small />}
              />
            </li>
          );
        }
        if ('query' in e) {
          return (
            // biome-ignore lint/a11y/useKeyWithClickEvents: an option of the listbox its search field drives with arrows and Enter (aria-activedescendant)
            <li
              key={`query:${e.query}`}
              {...active}
              className={`${active.className} palette-item`}
              onClick={() => fill(e.query)}
            >
              <Line
                icon="history"
                label={queryTitle(e.query)}
                trail={
                  group && (
                    <>
                      <span className="palette-group">{group}</span>
                      <Pressable
                        className="palette-clear"
                        tabIndex={-1}
                        onMouseDown={(ev) => ev.preventDefault()}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          clear();
                        }}
                      >
                        Clear
                      </Pressable>
                    </>
                  )
                }
              />
            </li>
          );
        }
        if ('item' in e) {
          const { item, hits, snip } = e.item;
          const extra = item.said ?? snip;
          return (
            // biome-ignore lint/a11y/useKeyWithClickEvents: an option of the listbox its search field drives with arrows and Enter (aria-activedescendant)
            <li
              key={itemKey(item)}
              {...active}
              className={`${active.className} palette-item`}
              onClick={() => runItem(item)}
            >
              <Line
                label={<Hl text={item.title} hits={hits} />}
                labelText={item.title}
                desc={itemMeta(item)}
                detail={extra && <Hl text={extra.text} hits={extra.hits} />}
                detailText={extra?.text}
                trail={group && <span className="palette-group">{group}</span>}
              />
            </li>
          );
        }
        const r = e.row;
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: an option of the listbox its search field drives with arrows and Enter (aria-activedescendant)
          <li key={r.cmd.id} {...active} onClick={() => run(r.cmd)}>
            <OneLine inRow className="palette-label" full={r.cmd.label}>
              <Hl text={r.cmd.label} hits={r.hits} />
            </OneLine>
            {r.cmd.key && <span className="palette-key">{keyText(r.cmd.key)}</span>}
            {group && <span className="palette-group">{group}</span>}
          </li>
        );
      })}
    </Listbox>
  );
}

// One palette row: icon, label and dimmed description on one 24px line, an optional detail line under it. Each text
// is a OneLine in a row (a quick input row): a cut one shows in full in its Tooltip.
function Line({
  icon,
  label,
  labelText,
  desc,
  detail,
  detailText,
  trail,
}: {
  icon?: string;
  label: ReactNode;
  labelText?: string;
  desc?: string;
  detail?: ReactNode;
  detailText?: string;
  trail?: ReactNode;
}) {
  return (
    <>
      <span className="palette-main">
        {icon && <Icon name={icon} small />}
        <OneLine inRow className="palette-label" full={labelText}>
          {label}
        </OneLine>
        {desc && (
          <OneLine inRow className="palette-desc">
            {desc}
          </OneLine>
        )}
        {trail}
      </span>
      {detail && (
        <OneLine inRow className="palette-detail" full={detailText}>
          {detail}
        </OneLine>
      )}
    </>
  );
}
