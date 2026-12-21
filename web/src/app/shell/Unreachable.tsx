import { useEffect, useState } from 'react';
import { apiUrl } from '../api';
import { Button, EmptyState, Inline } from '../../ui';
import { useMacName } from './statusbar/macName';
import { retryNow, useStore } from '../store';

// The window keeps its shell when the server goes away so after 5 s
// without the event stream the editor area says so instead of a spinner and queued prompts.
export function useUnreachable() {
  const connected = useStore((s) => s.ui.connected);
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (connected) return;
    const t = setTimeout(() => setLate(true), 5000);
    return () => clearTimeout(t);
  }, [connected]);
  return late;
}

const onThisMac = () => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(apiUrl('/'), location.href).hostname);

export function Unreachable() {
  const name = useMacName() || location.hostname;
  const retry = (
    <Button small onClick={retryNow}>
      Retry
    </Button>
  );
  if (onThisMac())
    return (
      <EmptyState
        size="md"
        icon="plug"
        title="The AgentView server is not running"
        hint="The menu bar app starts it: open AgentView from the menu bar, or run scripts/start.sh. Prompts wait until it is back"
        action={
          <Inline gap="8" justify="center">
            {retry}
          </Inline>
        }
      />
    );
  return (
    <EmptyState
      size="md"
      icon="plug"
      title={`Can't reach ${name}`}
      hint="NetBird must be connected and AgentView running on that Mac"
      action={
        <Inline gap="8" justify="center">
          {retry}
        </Inline>
      }
    />
  );
}
