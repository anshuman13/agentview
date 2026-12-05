import { Button } from './Button';
import { createStore } from './createStore';
import { Icon } from './Icon';
import { cx } from './util';

export type ToastTone = 'default' | 'ok' | 'err';
export type ToastOptions = { undo?: () => void; action?: { label: string; run: () => void }; tone?: ToastTone; ms?: number };
export type ToastItem = { text: string; id: number; tone: ToastTone; action?: { label: string; run: () => void } };

export const TOAST_MS = 5000;
const store = createStore<ToastItem | null>(null);
let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

// One toast at a time at the bottom of the screen; a new one replaces the last and restarts the timer. `undo` is an
// Undo action; the toast never runs it itself.
export function toast(text: string, { undo, action, tone = 'default', ms = TOAST_MS }: ToastOptions = {}) {
  const act = action ?? (undo && { label: 'Undo', run: undo });
  store.set({ text, id: ++seq, tone, ...(act && { action: act }) });
  clearTimeout(timer);
  timer = setTimeout(hideToast, ms);
}
export function hideToast() {
  clearTimeout(timer);
  store.set(null);
}
export const useToast = () => store.use();

const ICON: Record<ToastTone, string | undefined> = { default: undefined, ok: 'pass', err: 'error' };

// The polite live region and the toast in it; the region stays mounted so each new text is announced.
export function Toast({ text, tone = 'default', action, onAction, inline, id }: {
  text?: string;
  tone?: ToastTone;
  action?: string;
  onAction?: () => void;
  inline?: boolean;
  id?: number;
}) {
  const icon = ICON[tone];
  return (
    <div className={cx('ui-toast-region', inline && 'ui-toast-inline')} role="status" aria-live="polite" aria-atomic="true">
      {text && (
        <div className={cx('ui-toast', `ui-toast-${tone}`)} key={id}>
          {icon && <Icon name={icon} small />}
          <span className="ui-toast-text">{text}</span>
          {action && <Button size="sm" variant="plain" onClick={onAction}>{action}</Button>}
        </div>
      )}
    </div>
  );
}

// The app's one toast host, fed by toast(); mounted once in App.
export function Toaster() {
  const t = useToast();
  return <Toast id={t?.id} text={t?.text} tone={t?.tone} action={t?.action?.label} onAction={() => { t?.action?.run(); hideToast(); }} />;
}
