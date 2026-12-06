import { useEffect, useRef, useState } from 'react';
import { useAssistantStore } from '../data';
import type { ItemRow } from '../data/sync';
import type { Meeting } from '../wiki/data/wiki';
import { Icon } from '../../ui/Icon';
import { cssVars, Button, Pressable, toast } from '../../ui';

import { pinText } from '../../../../shared/util';

type Sel = { text: string; x: number; y: number };

// A non-empty selection inside the element; selectionchange covers mouse, keyboard and touch handles.
function useSelectionIn(el: React.RefObject<HTMLElement | null>) {
  const [sel, setSel] = useState<Sel | null>(null);
  useEffect(() => {
    const read = () => {
      const s = window.getSelection();
      const text = s?.toString().trim();
      if (!s || s.rangeCount === 0 || !text || !el.current?.contains(s.anchorNode) || !el.current.contains(s.focusNode))
        return setSel(null);
      const r = s.getRangeAt(0).getBoundingClientRect();
      setSel({ text, x: r.left + r.width / 2, y: r.bottom });
    };
    document.addEventListener('selectionchange', read);
    return () => document.removeEventListener('selectionchange', read);
  }, [el]);
  return [
    sel,
    () => {
      window.getSelection()?.removeAllRanges();
      setSel(null);
    },
  ] as const;
}

export function PinnableSummary({ m }: { m: Meeting }) {
  const store = useAssistantStore();
  const ref = useRef<HTMLParagraphElement>(null);
  const [sel, clear] = useSelectionIn(ref);
  const pin = async () => {
    if (!sel) return;
    const text = sel.text;
    clear();
    try {
      const row = await store.capture(text, 'note', m.profile, null, { id: m.id, title: m.title });
      await store.update(row, { title: text.slice(0, 120), text });
      toast('Pinned');
    } catch {
      toast('Not pinned');
    }
  };
  return (
    <>
      <p ref={ref} className="mt-summary">
        {m.summary}
      </p>
      {sel && (
        <Button
          variant="primary"
          small
          icon="pin"
          className="mt-pin-btn"
          style={cssVars({
            '--x': `${Math.min(Math.max(sel.x, 40), window.innerWidth - 40)}px`,
            '--y': `${sel.y + 8}px`,
          })}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void pin()}
        >
          Pin
        </Button>
      )}
    </>
  );
}

export function PinList({ pins, onOpen }: { pins: ItemRow[]; onOpen?: (r: ItemRow) => void }) {
  const store = useAssistantStore();
  const unpin = (r: ItemRow) => {
    void store.update(r, { deleted: 1 });
    toast('Unpinned', { undo: () => void store.update(r, { deleted: 0 }) });
  };
  return (
    <ul className="wk-claims mt-pins">
      {pins.map((r) => {
        const where = r.people?.trim();
        return (
          <li key={r.profile + r.id} className="wk-claim">
            <span className="wk-claim-text">{pinText(r)}</span>
            <span className="wk-claim-foot">
              {onOpen && where && r.meeting_id && (
                <Pressable className="mt-person" onClick={() => onOpen(r)}>
                  {where}
                </Pressable>
              )}
              <Button variant="ghost" small icon="close" title="Remove this pin" onClick={() => unpin(r)}>
                Unpin
              </Button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
