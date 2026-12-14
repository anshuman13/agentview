import { useEffect, useState } from 'react';
import { IconButton, TextField } from '../../../ui';
import { pressable, stored, useEscape } from '../../../ui/util';
import { bundled, knownMacs, macPort, macUrl, setApiBase, trusted, useApiBase } from '../../api';
import { switchedMac } from '../../store';
import { connectInfo, pingMac, thisComputer } from './macApi';
import type { Mac } from '../../../../../shared/protocol';
import { loadMacName, useMacName } from './macName';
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
  const url = macUrl(m, bundled ? macPort() : location.port);
  if (!m.self && !(await reachable(url))) return false;
  if (bundled) {
    chooseMac(url);
    return true;
  }
  const q = new URLSearchParams({ switched: '1' });
  const shell = stored('agentview.shell', 0);
  if (shell) q.set('shell', String(shell));
  location.href = `${url}/?${q}`;
  return true;
}

export function chooseMac(url: string) {
  setApiBase(url);
  loadMacName();
  switchedMac();
}

export function MacsPopover({ onClose }: { onClose: () => void }) {
  const name = useMacName();
  const [macs, setMacs] = useState<Mac[] | null>(null);
  const [error, setError] = useState('');
  const [netbird, setNetbird] = useState('');
  const [busy, setBusy] = useState('');
  const [address, setAddress] = useState('');
  const base = useApiBase();

  const connectTo = async () => {
    let u = address.trim().replace(/\/+$/, '');
    if (!u || busy) return;
    if (!/^https?:\/\//.test(u)) u = `http://${u}`;
    if (!trusted(u)) return setError("Use your Mac's NetBird name, like name.netbird.cloud.");
    await go({ name: u, url: u, running: 0, self: false });
  };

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
    // The phone remembers each address it used, so one Mac can be saved under its IP and its NetBird name.
    const others = (list: Mac[]) => {
      if (!bundled) return list;
      const seen = new Set([base, name]);
      return [
        ...thisComputer(base, list),
        ...list,
        ...knownMacs().map((k) => ({ name: k.name || k.url, url: k.url, running: 0, self: false })),
      ].filter((m) => {
        if (seen.has(m.url) || seen.has(m.name)) return false;
        seen.add(m.url).add(m.name);
        return true;
      });
    };
    const load = () =>
      connectInfo(`port=${macPort()}`)
        .then((d) => {
          setMacs(others(d.macs ?? []));
          setNetbird(d.netbird ?? '');
        })
        .catch((e) => (bundled ? setMacs(others([])) : setError(String(e))));
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 10_000);
    return () => clearInterval(t);
  }, [base, name]);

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
            <span className="mac-name">{name || (bundled ? base.replace(/^https?:\/\//, '') : location.hostname)}</span>
            <span className="detail">this Mac</span>
          </li>
          {macs?.map((m) => (
            <li key={m.url} className="clickable" {...pressable(() => void go(m))}>
              <span className={`dot ${m.running ? 'ok' : 'off'}`} />
              <span className="mac-name">{m.name}</span>
              <span className="detail">
                {busy === m.url
                  ? 'connecting'
                  : [m.self && 'you are here', m.running ? `${m.running} working` : 'idle'].filter(Boolean).join(', ')}
              </span>
            </li>
          ))}
        </ul>
        {error && <div className="connect-body muted">{error}</div>}
        {!error && !macs && <div className="connect-body muted">Looking on NetBird…</div>}
        {netbird && <div className="connect-body warn">{netbird}</div>}
        {bundled && (
          <form
            className="connect-body"
            onSubmit={(e) => {
              e.preventDefault();
              void connectTo();
            }}
          >
            <TextField
              bare
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="my-mac.netbird.cloud:7777"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              inputMode="url"
            />
          </form>
        )}
        {macs && macs.length === 0 && !netbird && (
          <div className="connect-body muted">No other Mac on NetBird runs AgentView.</div>
        )}
        <div className="connect-note muted small">Macs on NetBird that run AgentView. Click one to switch to it.</div>
      </div>
    </div>
  );
}
