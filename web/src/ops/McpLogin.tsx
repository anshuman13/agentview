import { useEffect, useState } from 'react';
import { send } from '../app/store';
import { Button } from '../ui';
import { command } from '../ui/util';
import { openConnectors } from './mcpActions';
import { addMcp, loginMcp } from './opsApi';

export function AddToChat({ name }: { name: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // biome-ignore lint/correctness/useExhaustiveDependencies: name is the trigger: another server clears the error
  useEffect(() => setError(''), [name]);
  const add = () => {
    setBusy(true);
    setError('');
    addMcp(name)
      .catch((e) => setError(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <Button icon="add" loading={busy} onClick={add}>
        Load in this chat
      </Button>
      {error && (
        <span className="mcp-act-error bad" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

// claude.ai connectors are authorized on claude.ai, for the account this chat runs on; the chat picks them up on reconnect.
export function ClaudeAiLogin({ name, live, account }: { name: string; live: boolean; account?: string }) {
  const [opened, setOpened] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: name is the trigger: another server resets the login
  useEffect(() => setOpened(false), [name]);
  useEffect(() => {
    if (!opened) return;
    const start = Date.now();
    const t = setInterval(() => {
      if (Date.now() - start > 10 * 60_000) clearInterval(t);
      else if (!document.hidden) window.dispatchEvent(new Event('agentview:mcp-connectors'));
    }, 5000);
    return () => clearInterval(t);
  }, [opened]);
  return (
    <div className="mcp-login">
      <div className="mcp-login-acts">
        <Button
          variant="primary"
          icon="link-external"
          onClick={() => {
            void openConnectors(account);
            setOpened(true);
          }}
        >
          Connect
        </Button>
        {opened && live && (
          <Button icon="debug-restart" onClick={() => send({ type: 'mcp_reconnect', name })}>
            Reconnect in chat
          </Button>
        )}
      </div>
      <div className="muted">
        {opened
          ? `Opened in ${account && account !== 'main' ? 'Chrome' : 'Firefox'} on the Mac. This page updates once you finish there.`
          : `Opens in ${account && account !== 'main' ? 'Chrome' : 'Firefox'} on the Mac.`}
      </div>
    </div>
  );
}

export function Login({ name, live }: { name: string; live: boolean }) {
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState('');
  // biome-ignore lint/correctness/useExhaustiveDependencies: name is the trigger: another server resets the login
  useEffect(() => {
    setOpened(false);
    setError('');
  }, [name]);
  useEffect(() => {
    if (!opened) return;
    const t = setInterval(() => !document.hidden && send({ type: 'mcp_status' }), 3000);
    return () => clearInterval(t);
  }, [opened]);
  const start = () => {
    setBusy(true);
    setError('');
    (live
      ? Promise.resolve()
      : addMcp(name).catch(() => {
          // Already added elsewhere is fine; if it is really missing, loginMcp fails and shows its error.
        })
    )
      .then(() => loginMcp(name))
      .then((r) => {
        if (r.authUrl) setOpened(true);
        else send({ type: 'mcp_status' });
      })
      .catch((e) => setError(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="mcp-login">
      <div className="mcp-login-acts">
        <Button variant="primary" icon="key" loading={busy} onClick={start}>
          {opened ? 'Open again' : 'Connect'}
        </Button>
        {opened && (
          <Button icon="globe" onClick={() => command('tab:browser')}>
            Show browser
          </Button>
        )}
      </div>
      {opened && (
        <div className="muted">The login page is open in Chrome on the Mac. This updates once you finish there.</div>
      )}
      {error && (
        <div className="bad" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
