import { useEffect, useState } from 'react';
import { IconButton } from '../../../ui';
import { pressable, stored, useEscape } from '../../../ui/util';
import { macPort, macUrl } from '../../api';
import { connectInfo, pingMac } from './macApi';
import type { Mac } from '../../../../../shared/protocol';
import { useMacName } from './macName';
import '../../../styles/features/connect.css';

export async function reachable(url: string) {
  try {
    await pingMac(url);
    return true;
  } catch {
    return false;
  }
}

async function switchMac(m: Mac) {
  const url = macUrl(m, location.port);
  if (!m.self && !(await reachable(url))) return false;
  const q = new URLSearchParams({ switched: '1' });
  const shell = stored('agentview.shell', 0);
  if (shell) q.set('shell', String(shell));
  location.href = `${url}/?${q}`;
  return true;
}

export function MacsPopover({ onClose }: { onClose: () => void }) {
  const name = useMacName();
  const [macs, setMacs] = useState<Mac[] | null>(null);
  const [error, setError] = useState('');
  const [netbird, setNetbird] = useState('');
  const [busy, setBusy] = useState('');

  const go = async (m: Mac) => {
    if (busy) return;
    setBusy(m.url);
    setError('');
    if (!(await switchMac(m))) {
      setBusy('');
      setError(`Can't reach ${m.name}. Is NetBird connected and AgentView running there?`);
    }
  };

  useEffect(() => {
    const load = () =>
      connectInfo(`port=${macPort()}`)
        .then((d) => {
          setMacs(d.macs ?? []);
          setNetbird(d.netbird ?? '');
        })
        .catch((e) => setError(String(e)));
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 10_000);
    return () => clearInterval(t);
  }, []);

  useEscape(onClose);

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: backdrop click closes; Escape closes too (useEscape)
    <div className="overlay connect-overlay" onClick={onClose}>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: only stops a click inside from reaching the backdrop */}
      <div className="switcher connect" onClick={(e) => e.stopPropagation()}>
        <div className="connect-head">
          <span>Macs</span>
          <span className="spacer" />
          <IconButton icon="close" label="Close" onClick={onClose} />
        </div>
        <ul className="macs">
          <li className="current">
            <span className="dot ok" />
            <span className="mac-name">{name || location.hostname}</span>
            <span className="detail">in use</span>
          </li>
          {macs?.map((m) => (
            <li key={m.url} className="clickable" {...pressable(() => void go(m))}>
              <span className={`dot ${m.running ? 'ok' : 'off'}`} />
              <span className="mac-name">{m.name}</span>
              <span className="detail">
                {busy === m.url ? 'connecting' : m.running ? `${m.running} working` : 'idle'}
              </span>
            </li>
          ))}
        </ul>
        {error && <div className="connect-body muted">{error}</div>}
        {!error && !macs && <div className="connect-body muted">Looking on NetBird…</div>}
        {netbird && <div className="connect-body warn">{netbird}</div>}
        {macs && macs.length === 0 && !netbird && (
          <div className="connect-body muted">No other Mac on NetBird runs AgentView.</div>
        )}
        <div className="connect-note muted small">Macs on NetBird that run AgentView. Click one to switch to it.</div>
      </div>
    </div>
  );
}
