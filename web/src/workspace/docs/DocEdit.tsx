import { useEffect, useRef, useState, type RefObject } from 'react';
import { sendToChat } from '../../app/store';

import { cssVars, Button, TextField, toast } from '../../ui';
import { docAskPrompt } from '../../../../shared/wiki/docEdit';
import { useSelectionAt, type SelectionAt } from '../../ui/hooks/useSelectionAt';

// Text selected in the rendered doc outside a block being edited.
export const useSelectionAsk = (body: RefObject<HTMLElement | null>, scroller: RefObject<HTMLDivElement | null>) =>
  useSelectionAt(body, scroller, 320, (sel) => !body.current?.querySelector('.doc-b-edit')?.contains(sel.anchorNode));

export function DocAsk({
  path,
  at,
  onDone,
  open,
}: {
  path: string;
  at: SelectionAt;
  onDone: () => void;
  open: { current: boolean };
}) {
  const [typing, setTyping] = useState(false);
  const [ask, setAsk] = useState('');
  useEffect(() => {
    open.current = typing;
    return () => {
      open.current = false;
    };
  }, [typing, open]);
  const self = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => !self.current?.contains(e.target as Node) && typing && onDone();
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [typing, onDone]);
  const send = () => {
    if (!ask.trim()) return;
    sendToChat(docAskPrompt(path, at.quote, ask));
    toast('Sent to the chat');
    document.getSelection()?.removeAllRanges();
    onDone();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: mousedown only keeps the page selection; the controls inside are buttons and a field
    <div
      ref={self}
      className="doc-ask"
      style={cssVars({ '--x': `${at.x}px`, '--y': `${at.y}px` })}
      onMouseDown={(e) => !typing && e.preventDefault()}
    >
      {typing ? (
        <>
          <TextField
            bare
            autoFocus
            placeholder="What should change?"
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') send();
              if (e.key === 'Escape') onDone();
            }}
          />
          <Button small variant="primary" disabled={!ask.trim()} onClick={send}>
            Send
          </Button>
        </>
      ) : (
        <Button small variant="primary" icon="sparkle" onClick={() => setTyping(true)}>
          Ask Claude
        </Button>
      )}
    </div>
  );
}

export function BlockEditor({
  raw,
  onSave,
  onCancel,
}: {
  raw: string;
  onSave: (text: string) => Promise<void> | void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(raw.replace(/\s+$/, ''));
  const [saving, setSaving] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: value is the trigger: new text resizes the box
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  const save = async () => {
    setSaving(true);
    try {
      await onSave(value);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="doc-editor">
      <TextField
        bare
        multiline
        ref={area}
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel();
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save();
        }}
      />
      <div className="doc-editor-bar">
        <Button small variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button small variant="primary" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  );
}
