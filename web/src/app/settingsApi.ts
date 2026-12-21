import type { PublicSettings } from '../../../shared/protocol';
import { apiUrl, fetchJson } from './api';

export const fetchSettings = () => fetchJson<PublicSettings>(apiUrl('/api/settings'));

export const saveMacLabel = (macLabel: string) =>
  fetchJson<PublicSettings>(apiUrl('/api/settings'), { method: 'POST', body: JSON.stringify({ macLabel }) });
