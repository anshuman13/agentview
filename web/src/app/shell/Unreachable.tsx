import { useEffect, useState } from 'react';
import { apiBase, apiUrl } from '../api';
import { Button, EmptyState, Inline } from '../../ui';
import { tauriInvoke } from '../runtime/tauri';
import { useMacName } from './statusbar/macName';
import { chooseMac } from './statusbar/MacsPopover';
import { thisComputer } from './statusbar/macApi';
import { retryNow, useStore } from '../store';

// The window keeps its shell when the server goes away (the desktop app loads its UI from the bundle), so after 5 s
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

// In the desktop window the panel can start the menu bar app's launchd job (`server_start` in app/src-tauri/src/lib.rs);
// the Tauri bridge exists only there, so a browser tab keeps just Retry.
function StartServer({ onResult }: { onResult: (hint: string) => void }) {
  const [busy, setBusy] = useState(false);
  const invoke = tauriInvoke();
  if (!invoke) return null;
  const start = async () => {
    setBusy(true);
    try {
      const found = await invoke<boolean>('server_start');
      onResult(
        found
          ? 'Starting the server. The window reconnects when it answers'
          : 'The menu bar app is not installed: run scripts/start.sh',
      );
      if (found) retryNow();
    } catch (e) {
      onResult(`Could not start the server: ${String(e)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button small variant="primary" loading={busy} onClick={() => void start()}>
      Start server
    </Button>
  );
}

export function Unreachable() {
  const name = useMacName() || apiBase().replace(/^https?:\/\//, '');
  const [result, setResult] = useState('');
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
        hint={
          result ||
          'The menu bar app starts it: open AgentView from the menu bar, or run scripts/start.sh. Prompts wait until it is back'
        }
        action={
          <Inline gap="8" justify="center">
            <StartServer onResult={setResult} />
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
          {thisComputer(apiBase(), []).map((m) => (
            <Button key={m.url} small variant="primary" onClick={() => chooseMac(m.url)}>
              Use this computer
            </Button>
          ))}
          {retry}
        </Inline>
      }
    />
  );
}
