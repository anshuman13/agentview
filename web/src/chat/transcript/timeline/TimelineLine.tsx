import { useState, type ReactNode } from 'react';
import { Pressable } from '../../../ui';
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

// One timeline row: its dot on the rail, one line that opens in place, and what it shows open.
export function Line({
  state,
  text,
  end,
  actions,
  startOpen = false,
  className,
  children,
}: {
  state: StepState;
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
          <span className="tr-tl-text">{text}</span>
          {end}
        </Pressable>
        {actions}
      </div>
      {open && children}
    </li>
  );
}

export const label = (verb: string, object: string, mono?: boolean) => (
  <>
    {verb && <span className="tr-verb">{verb} </span>}
    <span className={mono ? 'tr-obj mono' : 'tr-obj'}>{object}</span>
  </>
);
