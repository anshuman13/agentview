import { useEffect } from 'react';
import { Button } from '../Button';
import { createStore } from '../hooks/createStore';
import { Icon } from '../Icon';
import { cx } from '../util';

export type ToastTone = 'default' | 'ok' | 'err';
export type ToastOptions = {
  undo?: () => void;
  action?: { label: string; run: () => void };
  tone?: ToastTone;
  ms?: number;
};
export type ToastItem = { text: string; id: number; tone: ToastTone; action?: { label: string; run: () => void } };

export const TOAST_MS = 5000;
const store = createStore<ToastItem | null>(null);
let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let left = 0;
let due = 0;
const holds = new Set<string>();

const arm = (ms: number) => {
  clearTimeout(timer);
  left = ms;
  due = Date.now() + ms;
  if (!holds.size) timer = setTimeout(hideToast, ms);
};

// One toast at a time at the bottom of the screen; a new one replaces the last and restarts the timer. `undo` is an
// Undo action; the toast never runs it itself.
export function toast(text: string, { undo, action, tone = 'default', ms = TOAST_MS }: ToastOptions = {}) {
  const act = action ?? (undo && { label: 'Undo', run: undo });
  store.set({ text, id: ++seq, tone, ...(act && { action: act }) });
  arm(ms);
}
export function hideToast() {
  clearTimeout(timer);
  store.set(null);
}

// The timer stops while the toast is hovered or focused or the window is in the background (`why` names each hold), and
// restarts with the time that was left, at least a second, when the last hold ends.
export function holdToast(why: string, on: boolean) {
  if (on === holds.has(why)) return;
  if (on) {
    if (!holds.size) {
      clearTimeout(timer);
      left = Math.max(0, due - Date.now());
    }
    holds.add(why);
    return;
  }
  holds.delete(why);
  if (!holds.size && store.get()) arm(Math.max(left, 1000));
}
export const useToast = () => store.use();

const ICON: Record<ToastTone, string | undefined> = { default: undefined, ok: 'pass', err: 'error' };

// The polite live region and the toast in it; the region stays mounted so each new text is announced.
export function Toast({
  text,
  tone = 'default',
  action,
  onAction,
  inline,
  id,
  onHold,
}: {
  text?: string;
  tone?: ToastTone;
  action?: string;
  onAction?: () => void;
  inline?: boolean;
  id?: number;
  onHold?: (why: string, on: boolean) => void;
}) {
  const icon = ICON[tone];
  return (
    <div
      className={cx('ui-toast-region', inline && 'ui-toast-inline')}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {text && (
        <div
          className={cx('ui-toast', `ui-toast-${tone}`)}
          key={id}
          onMouseEnter={() => onHold?.('hover', true)}
          onMouseLeave={() => onHold?.('hover', false)}
          onFocus={() => onHold?.('focus', true)}
          onBlur={() => onHold?.('focus', false)}
        >
          {icon && <Icon name={icon} small />}
          <span className="ui-toast-text">{text}</span>
          {action && (
            <Button small variant="ghost" onClick={onAction}>
              {action}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

// The app's one toast host, fed by toast(); mounted once in App.
export function Toaster() {
  const t = useToast();
  useEffect(() => {
    const away = () => holdToast('window', !document.hasFocus());
    away();
    window.addEventListener('blur', away);
    window.addEventListener('focus', away);
    return () => {
      window.removeEventListener('blur', away);
      window.removeEventListener('focus', away);
    };
  }, []);
  useEffect(() => {
    if (!t) {
      holdToast('hover', false);
      holdToast('focus', false);
    }
  }, [t]);
  return (
    <Toast
      id={t?.id}
      text={t?.text}
      tone={t?.tone}
      action={t?.action?.label}
      onHold={holdToast}
      onAction={() => {
        t?.action?.run();
        hideToast();
      }}
    />
  );
}
