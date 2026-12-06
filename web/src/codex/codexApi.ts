import { apiUrl, fetchJson } from '../app/api';

export const postFocus = (body: { title: string | null; end: number }) =>
  fetchJson(apiUrl('/api/focus'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

export const deleteFocus = () => fetchJson(apiUrl('/api/focus'), { method: 'DELETE' });

const RESOLVED_URL = '/api/questions/resolved';

export const fetchResolvedQuestions = () => fetchJson<string[]>(apiUrl(RESOLVED_URL));

export const postResolvedQuestion = (key: string) =>
  fetchJson(apiUrl(`${RESOLVED_URL}?key=${encodeURIComponent(key)}`), { method: 'POST' });
