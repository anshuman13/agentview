import { useEffect, useState } from 'react';
import { IconButton, Pressable } from '../../ui';
import { Icon } from '../../ui/Icon';
import QRCode from 'qrcode';
import { useEscape } from '../../ui/util';
import { macPort } from '../api';
import { connectInfo } from './macApi';
import '../../styles/features/connect.css';

export function ConnectPopover({ onClose }: { onClose: () => void }) {
  const [urls, setUrls] = useState<string[] | null>(null);
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');
  const [apk, setApk] = useState(false);

  useEffect(() => {
    connectInfo<{ urls: string[] }>(`peer=1&port=${macPort()}`)
      .then((d) => setUrls(d.urls))
      .catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    if (!urls?.[0]) return;
    QRCode.toDataURL(apk ? `${urls[0]}/api/app.apk` : urls[0], { margin: 2, width: 180, color: { dark: '#000000', light: '#ffffff' } }).then(setQr);
  }, [urls, apk]);

  useEscape(onClose);

  return (
    <div className="overlay connect-overlay" onClick={onClose}>
      <div className="switcher connect" onClick={(e) => e.stopPropagation()}>
        <div className="connect-head">
          <span>Open on phone</span>
          <span className="spacer" />
          <IconButton icon="close" label="Close" size="sm" onClick={onClose} />
        </div>
        {error && <div className="connect-body muted">{error}</div>}
        {urls && urls.length === 0 && <div className="connect-body muted">NetBird is not connected on this Mac.</div>}
        {urls && urls.length > 0 && (
          <div className="connect-body">
            <div className="connect-tabs">
              <Pressable className={apk ? '' : 'active'} onClick={() => setApk(false)}>Open in browser</Pressable>
              <Pressable className={apk ? 'active' : ''} onClick={() => setApk(true)}>Android app</Pressable>
            </div>
            {qr && <img className="connect-qr" src={qr} alt={urls[0]} />}
            <div className="connect-url">{apk ? `${urls[0]}/api/app.apk` : urls[0]}</div>
            {urls.length > 1 && (
              <ul className="connect-others muted small">
                {urls.slice(1).map((u) => <li key={u}>{u}</li>)}
              </ul>
            )}
          </div>
        )}
        <div className="connect-note muted small">
          Works from anywhere when the phone is signed in to NetBird.
        </div>
      </div>
    </div>
  );
}
