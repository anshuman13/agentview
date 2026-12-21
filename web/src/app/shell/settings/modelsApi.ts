import { apiUrl, fetchJson } from '../../api';
import type { Provider, PublicSettings } from '../../../../../shared/protocol';
import type {
  RouterSettings,
  RouterCatalog,
  ModelSlot,
  OpenRouterModels,
  OpenRouterView,
} from '../../../../../shared/workspace/openrouter';

export const fetchOpenRouter = () => fetchJson<OpenRouterView>(apiUrl('/api/openrouter'));

export const saveOpenRouter = (body: { key: string; default: ModelSlot; models: OpenRouterModels }) =>
  fetchJson<OpenRouterView>(apiUrl('/api/openrouter'), { method: 'POST', body: JSON.stringify(body) });

export const saveDefaultProvider = (defaultProvider: Provider) =>
  fetchJson<PublicSettings>(apiUrl('/api/settings'), { method: 'POST', body: JSON.stringify({ defaultProvider }) });

const nativeEndpoint = '/api/openrouter/native';
export const fetchNative = (refresh: boolean) =>
  fetchJson<RouterSettings & { catalog: RouterCatalog }>(apiUrl(nativeEndpoint + (refresh ? '?refresh=1' : '')));
export const saveNative = (patch: object) =>
  fetchJson<RouterSettings>(apiUrl(nativeEndpoint), { method: 'POST', body: JSON.stringify(patch) });
