import { useLayoutEffect, useRef, useState } from 'react';
import { shellRows, type ShellRow } from '../../../../shared/chat/backgroundShells';
import { useStore } from '../../app/store';
import { Icon } from '../../ui/Icon';
import { IconButton, Pressable, Tooltip } from '../../ui';
import { useTick } from '../../ui/util';
import { stopTask } from '../chatActions';
import { Shell } from '../transcript/rows/StepDetail';

const NONE: never[] = [];

// Shell commands the agent left running in the background under "Running N", each with how long it has run and a Stop;
// a finished one drops off. Every row opens to its command and output. Android: Composer.kt BackgroundShells.
export function BackgroundShells() {
  const shells = useStore((s) => s.session.shells ?? NONE);
  const now = useTick(
    1000,
    shells.some((t) => !t.endedAt),
  );
  const [open, setOpen] = useState<string | null>(null);
  const { running } = shellRows(shells, now);
  if (!running.length) return null;
  const row = (t: ShellRow) => (
    <div key={t.toolUseId}>
      <div className="cp-bg-row">
        <Pressable
          className="cp-bg-done"
          aria-expanded={open === t.toolUseId}
          onClick={() => setOpen(open === t.toolUseId ? null : t.toolUseId)}
        >
          <Icon name={t.failed ? 'error' : 'terminal'} small color={t.failed ? 'var(--err)' : undefined} />
          <Tooltip text={t.label}>
            <span className="cp-bg-label">{t.label}</span>
          </Tooltip>
          <span className={t.failed ? 'cp-bg-time cp-bg-failed' : 'cp-bg-time'}>{t.time}</span>
          <Icon name={open === t.toolUseId ? 'chevron-down' : 'chevron-right'} small />
        </Pressable>
        <span className="cp-bg-slot">
          <IconButton icon="debug-stop" label={`Stop ${t.label}`} onClick={() => stopTask(t.toolUseId)} />
        </span>
      </div>
      {open === t.toolUseId && (
        <ShellOutput text={t.detail} command={shells.find((x) => x.toolUseId === t.toolUseId)?.command} />
      )}
    </div>
  );
  return (
    <div className="cp-bg" role="group" aria-label="Background tasks">
      <div className="cp-bg-row cp-bg-head">
        <span className="cp-bg-label">Running {running.length}</span>
      </div>
      {running.map(row)}
    </div>
  );
}

// The open output follows its end as a running command writes more; the command line gets the Bash step's colours.
function ShellOutput({ text, command }: { text: string; command?: string }) {
  const head = command ? `$ ${command}` : '';
  const colored = head && text.startsWith(head);
  const ref = useRef<HTMLPreElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: text is the trigger: new output scrolls to the end
  useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [text]);
  return (
    <pre ref={ref} className="cp-bg-out">
      {colored ? (
        <>
          <span className="sh-prompt">$ </span>
          <Shell src={command ?? ''} />
          {text.slice(head.length)}
        </>
      ) : (
        text
      )}
    </pre>
  );
}
