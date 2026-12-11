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
  second?: { value: string; placeholder: string };
  extra?: { label: string; run: () => Promise<unknown> };
  run: (value: string, second: string) => Promise<unknown>;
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
  second,
  extra,
  run,
  onClose,
}: ConfirmRequest & { onClose: () => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(input?.value ?? '');
  const [value2, setValue2] = useState(second?.value ?? '');
  const empty = Boolean((input && !value.trim()) || (second && !value2.trim()));
  useEffect(() => (input ? field.current?.focus() : ok.current?.focus()), []);
  const calm = Boolean(input || neutral);
  const go = (close: () => void) => {
    if (empty) return;
    void run(value.trim(), value2.trim());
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
          <Button ref={ok} variant={calm ? 'primary' : 'danger'} disabled={empty} onClick={() => go(close)}>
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
          {second && (
            <input
              className="ui-dialog-input"
              value={value2}
              placeholder={second.placeholder}
              spellCheck={false}
              onChange={(e) => setValue2(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && go(close)}
            />
          )}
          {warning && <div className="ui-dialog-warning">{warning}</div>}
        </>
      )}
    </Dialog>
  );
}
