import { useEffect, useState } from 'react';
import { IconButton, SegmentedControl } from '../../../ui';
import { Icon } from '../../../ui/Icon';
import QRCode from 'qrcode';
import { useEscape } from '../../../ui/util';
import { macPort } from '../../api';
import { connectInfo } from '../statusbar/macApi';
import '../../../styles/features/connect.css';

const TARGETS = [
  { value: 'web', label: 'Open in browser' },
  { value: 'apk', label: 'Android app' },
];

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
    QRCode.toDataURL(apk ? `${urls[0]}/api/app.apk` : urls[0], {
      margin: 2,
      width: 180,
      color: { dark: '#000000', light: '#ffffff' },
    }).then(setQr);
  }, [urls, apk]);

  useEscape(onClose);

  return (
    <div className="overlay connect-overlay" onClick={onClose}>
      <div className="switcher connect" onClick={(e) => e.stopPropagation()}>
        <div className="connect-head">
          <h2>Open on phone</h2>
          <IconButton icon="close" label="Close" onClick={onClose} />
        </div>
        {error && <div className="connect-body connect-msg">{error}</div>}
        {urls && urls.length === 0 && (
          <div className="connect-body connect-msg">NetBird is not connected on this Mac.</div>
        )}
        {urls && urls.length > 0 && (
          <div className="connect-body">
            <SegmentedControl
              label="Open as"
              options={TARGETS}
              value={apk ? 'apk' : 'web'}
              onChange={(v) => setApk(v === 'apk')}
            />
            {qr && <img className="connect-qr" src={qr} alt={urls[0]} />}
            <div className="connect-url">{apk ? `${urls[0]}/api/app.apk` : urls[0]}</div>
            {urls.length > 1 && (
              <ul className="connect-others">
                {urls.slice(1).map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="connect-note">Works from anywhere when the phone is signed in to NetBird.</div>
      </div>
    </div>
  );
}
