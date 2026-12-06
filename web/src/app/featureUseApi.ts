import type { PublicSettings } from '../../../shared/protocol';
import type { UseClients, UseDays } from '../../../shared/workspace/featureUse';
import { apiUrl, bundled, fetchJson } from './api';

export const postFeatureUse = (id: string) =>
  fetchJson<{ recorded: boolean }>(apiUrl('/api/feature-use'), {
    method: 'POST',
    body: JSON.stringify({ id, client: bundled ? 'desktop' : 'web' }),
  });

export const fetchFeatureUse = () =>
  fetchJson<{ on: boolean; days: UseDays; clients?: UseClients }>(apiUrl('/api/feature-use'));

export const saveFeatureUse = (featureUse: boolean) =>
  fetchJson<PublicSettings>(apiUrl('/api/settings'), { method: 'POST', body: JSON.stringify({ featureUse }) });

export const saveHiddenFeatures = (hiddenFeatures: string[]) =>
  fetchJson<PublicSettings>(apiUrl('/api/settings'), { method: 'POST', body: JSON.stringify({ hiddenFeatures }) });
