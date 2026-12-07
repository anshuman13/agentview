import { Hl } from '../../ui/util';
import { FileIcon } from '../../workspace/files/FileIcon';
import { chatPlace, useWorkspace } from '../../sessions/pickers/folders';
import type { SavedSession } from '../../../../shared/protocol';

type Props = {
  items: { item: string | object; hits: number[] }[];
  kind: string | undefined;
  popId: string;
  sel: number;
  choose: (i: number) => void;
};

export function PopItems({ items, kind, popId, sel, choose }: Props) {
  const { folders } = useWorkspace(kind);
  return (
    <>
      {items.map((r, i) => {
        if (kind === 'command') {
          const c = r.item as { name: string; description: string };
          return (
            // biome-ignore lint/a11y/useFocusableInteractive: an option of the listbox the composer field drives with arrows and Enter (aria-activedescendant)
            <li
              key={c.name}
              id={`${popId}-${i}`}
              // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: an li option inside the listbox ul is the ARIA listbox pattern
              role="option"
              aria-selected={i === sel}
              className={i === sel ? 'active' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(i);
              }}
            >
              <span className="cp-name">
                /<Hl text={c.name} hits={r.hits} />
              </span>
              <span className="cp-detail">{c.description}</span>
            </li>
          );
        }
        if (typeof r.item === 'object' && 'sessionId' in r.item) {
          const c = r.item as SavedSession;
          return (
            // biome-ignore lint/a11y/useFocusableInteractive: an option of the listbox the composer field drives with arrows and Enter (aria-activedescendant)
            <li
              key={c.sessionId}
              id={`${popId}-${i}`}
              // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: an li option inside the listbox ul is the ARIA listbox pattern
              role="option"
              aria-selected={i === sel}
              className={i === sel ? 'active' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(i);
              }}
            >
              <span className="cp-name">
                <Hl text={c.title} hits={r.hits} />
              </span>
              <span className="cp-detail">{chatPlace(folders, c.cwd)}</span>
            </li>
          );
        }
        const f = r.item as string;
        const base = f.lastIndexOf('/') + 1;
        return (
          // biome-ignore lint/a11y/useFocusableInteractive: an option of the listbox the composer field drives with arrows and Enter (aria-activedescendant)
          <li
            key={f}
            id={`${popId}-${i}`}
            // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: an li option inside the listbox ul is the ARIA listbox pattern
            role="option"
            aria-selected={i === sel}
            className={i === sel ? 'active' : ''}
            onMouseDown={(e) => {
              e.preventDefault();
              choose(i);
            }}
          >
            <FileIcon name={f} />
            <span className="cp-name">
              <Hl text={f.slice(base)} hits={r.hits} from={base} />
            </span>
            <span className="cp-detail">
              <Hl text={f.slice(0, Math.max(base - 1, 0))} hits={r.hits} />
            </span>
          </li>
        );
      })}
    </>
  );
}
