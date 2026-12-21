import { useState, type ReactNode } from 'react';
import { Pressable } from '../../../ui';
import { Icon } from '../../../ui/Icon';
import type { StepState } from '../../../../../shared/chat/timeline';

const STATE_WORD: Record<StepState, string> = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  blocked: 'Blocked',
  stopped: 'Stopped',
};

export const Dot = ({ state }: { state: StepState }) => (
  <span className={`tr-tl-dot ${state}`} role="img" aria-label={STATE_WORD[state]} />
);

// One timeline row: its dot on the rail, one line that opens in place, and what it shows open. A row with something to
// open ends in a chevron.
export function Line({
  state,
  name,
  text,
  end,
  actions,
  startOpen = false,
  className,
  children,
}: {
  state: StepState;
  name?: string;
  text: ReactNode;
  end?: ReactNode;
  actions?: ReactNode;
  startOpen?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <li className={`tr-tl-row ${state}${open ? ' open' : ''}${className ? ` ${className}` : ''}`}>
      <Dot state={state} />
      <div className="tr-tl-bar">
        <Pressable
          className="tr-tl-line"
          aria-expanded={children ? open : undefined}
          onClick={() => children && setOpen((v) => !v)}
        >
          <span className="tr-tl-text">
            {name && <span className="tr-tl-tool">{name}</span>}
            {text}
          </span>
          {end}
          {children && (
            <span className="tr-tl-chev">
              <Icon name={open ? 'chevron-down' : 'chevron-right'} small />
            </span>
          )}
        </Pressable>
        {actions}
      </div>
      {open && children}
    </li>
  );
}

// Claude's text between tool calls: a grey dot on the rail and the text.
export const NoteLine = ({ children }: { children: ReactNode }) => (
  <li className="tr-tl-row note">
    <span className="tr-tl-dot note" aria-hidden="true" />
    <div className="tr-tl-note">{children}</div>
  </li>
);

export const label = (verb: string, object: string, mono?: boolean) => (
  <>
    {verb && <span className="tr-verb">{verb} </span>}
    <span className={mono ? 'tr-obj mono' : 'tr-obj'}>{object}</span>
  </>
);
