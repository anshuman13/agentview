import type { PublicSettings } from '../../../shared/protocol';
import { apiUrl, fetchJson } from './api';

export const fetchSettings = () => fetchJson<PublicSettings>(apiUrl('/api/settings'));

// The label this Mac shows instead of its hostname; '' goes back to the hostname.
export const saveMacLabel = (macLabel: string) =>
  fetchJson<PublicSettings>(apiUrl('/api/settings'), { method: 'POST', body: JSON.stringify({ macLabel }) });
