import type { PublicSettings } from '../../../shared/protocol';
import { apiUrl, fetchJson } from './api';

export const fetchSettings = () => fetchJson<PublicSettings>(apiUrl('/api/settings'));
