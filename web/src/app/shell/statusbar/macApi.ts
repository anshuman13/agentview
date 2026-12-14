import { tauriInvoke } from '../../runtime/tauri';
import { apiUrl } from '../../api';
import { api } from '../../store';
import type { Mac } from '../../../../../shared/protocol';
import type { Connect } from './macName';

export const connectInfo = <T = Connect>(query: string): Promise<T> =>
  fetch(apiUrl(`/api/connect?${query}`)).then((r) => r.json());

export const pingMac = (url: string) =>
  fetch(`${url}/api/connect?peer=1`, { mode: 'no-cors', signal: AbortSignal.timeout(4000) });

export const openExternal = (url: string) =>
  void fetch(api('/api/open'), { method: 'POST', body: JSON.stringify({ url }) });

// In the desktop window the computer it runs on is always a choice, so a Mac that stopped answering cannot hold the
// window: the list of Macs comes from the connected Mac and is empty when that one is down.
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;
export const thisComputer = (base: string, list: Mac[], desktop = Boolean(tauriInvoke())): Mac[] =>
  !desktop || !base || LOCAL.test(new URL(base).hostname) || list.some((m) => m.self)
    ? []
    : [{ name: 'This computer', url: `http://localhost:${new URL(base).port}`, running: 0, self: true }];
