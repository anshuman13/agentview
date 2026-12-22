import { routerTools } from './tools.js';
import { transcripts } from './journal.js';
import { nativeDriver } from './driver.js';
import { configured, nativeSettings } from './settings.js';
import type { ProviderStrategy } from '../types.js';

export const unavailable = 'Native OpenRouter is unavailable';

export const nativeStrategy: ProviderStrategy = {
  driver: (_, resume, fork, unattended) => {
    if (!unattended && (!fork || resume))
      return (host) => nativeDriver(host, routerTools(host), undefined, resume, fork);
    throw new Error(unavailable);
  },
  verifyLimits: async (_, resume) => {
    if (resume || configured()) return;
    throw new Error(unavailable);
  },
  accounts: () => [],
  logins: async () => [{ id: 'openrouter', name: 'OpenRouter', state: configured() ? 'in' : 'none', command: '' }],
  usage: { keys: async () => [], sample: async () => null, chatKey: () => 'openrouter' },
  transcripts,
  connectors: null,
  memory: async () => [],
  memoryDirs: () => [],
  memoryFolders: async () => [],
  resume: () => null,
  mcp: {
    probe: async () => [],
    servers: async () => ({}),
    serversFile: '',
    config: async () => [],
    def: async () => undefined,
  },
  settings: nativeSettings,
  modelSet: 'openrouter',
  unattended: {
    limits: () => {
      throw new Error(unavailable);
    },
  },
};
