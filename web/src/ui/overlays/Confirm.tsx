import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../Button';
import { Dialog } from './Dialog';

export type ConfirmRequest = {
  title: string;
  detail: string;
  body?: ReactNode;
  warning?: string;
  action: string;
  icon?: string;
  cancel?: string;
  neutral?: boolean;
  input?: { value: string; placeholder: string; maxLength?: number };
  extra?: { label: string; run: () => Promise<unknown> };
  run: (value: string) => Promise<unknown>;
};

// Asks before a change that cannot be undone: a Dialog with role="alertdialog", Cancel and one action named by its verb.
export function Confirm({
  title,
  detail,
  body,
  warning,
  action,
  icon,
  cancel,
  neutral,
  input,
  extra,
  run,
  onClose,
}: ConfirmRequest & { onClose: () => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(input?.value ?? '');
  useEffect(() => (input ? field.current?.focus() : ok.current?.focus()), []);
  const calm = Boolean(input || neutral);
  const go = (close: () => void) => {
    if (input && !value.trim()) return;
    void run(value.trim());
    close();
  };
  return (
    <Dialog
      alert
      title={title}
      detail={detail}
      icon={icon ?? 'warning'}
      tone={calm ? 'neutral' : 'warn'}
      onClose={onClose}
      actions={(close) => (
        <>
          <Button onClick={close}>{cancel ?? 'Cancel'}</Button>
          {extra && (
            <Button
              onClick={() => {
                void extra.run();
                close();
              }}
            >
              {extra.label}
            </Button>
          )}
          <Button
            ref={ok}
            variant={calm ? 'primary' : 'danger'}
            disabled={Boolean(input && !value.trim())}
            onClick={() => go(close)}
          >
            {action}
          </Button>
        </>
      )}
    >
      {(close) => (
        <>
          {body}
          {input && (
            <input
              ref={field}
              className="ui-dialog-input"
              value={value}
              placeholder={input.placeholder}
              maxLength={input.maxLength}
              spellCheck={false}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && go(close)}
            />
          )}
          {warning && <div className="ui-dialog-warning">{warning}</div>}
        </>
      )}
    </Dialog>
  );
}
