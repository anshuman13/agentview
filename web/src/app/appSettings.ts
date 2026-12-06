import { ACCOUNT_LABEL, type Provider, type ProviderOption } from '../../../shared/protocol';
import { WORKSPACE } from '../../../shared/workspace/workspace';
import { createStore } from '../ui/hooks/createStore';
import { fetchSettings } from './settingsApi';

export const appSettings = createStore<{
  deploy: boolean;
  providers: ProviderOption[];
  defaultProvider: Provider;
  roots: string[];
  personalRoot: string;
  featureUse: boolean;
  hiddenFeatures: string[];
  macLabel: string;
}>({
  deploy: false,
  providers: [],
  defaultProvider: 'claude',
  roots: ['workspace'],
  personalRoot: '',
  featureUse: false,
  hiddenFeatures: [],
  macLabel: '',
});

// The server's settings file decides which integrations show and what the Claude accounts are called.
export async function loadAppSettings() {
  const s = await fetchSettings().catch(() => null);
  if (!s) return;
  Object.assign(ACCOUNT_LABEL, s.accountLabels);
  WORKSPACE.personalRoot = s.personalRoot ?? '';
  appSettings.patch({
    deploy: s.deploy,
    providers: s.providers ?? [],
    defaultProvider: s.defaultProvider ?? 'claude',
    roots: s.roots ?? ['workspace'],
    personalRoot: WORKSPACE.personalRoot,
    featureUse: s.featureUse ?? false,
    hiddenFeatures: s.hiddenFeatures ?? [],
    macLabel: s.macLabel ?? '',
  });
}
