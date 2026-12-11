import type { HistoryEntry } from '../../../../../shared/protocol';
import { apiUrl, fetchJson } from '../../../app/api';
import { api } from '../../../app/store';

// Local History routes; a chat names the repo of a file linked from another chat.
const url = (path: string, chat?: string, id?: string) => {
  const u = `/api/local-history?path=${encodeURIComponent(path)}${id ? `&id=${encodeURIComponent(id)}` : ''}`;
  return chat ? apiUrl(`${u}&chat=${encodeURIComponent(chat)}`) : api(u);
};

export const fetchHistory = (path: string, chat?: string) =>
  fetchJson<{ entries: HistoryEntry[] }>(url(path, chat)).then((r) => r.entries);

export const fetchHistoryText = (path: string, id: string, chat?: string) =>
  fetchJson<{ text: string }>(url(path, chat, id)).then((r) => r.text);

export const deleteHistoryEntry = (path: string, id: string, chat?: string) =>
  fetchJson(url(path, chat, id), { method: 'DELETE' });

export const postAgentEdit = (path: string, text: string, chat?: string) =>
  fetchJson(chat ? apiUrl(`/api/local-history?chat=${encodeURIComponent(chat)}`) : api('/api/local-history'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path, text }),
  });
