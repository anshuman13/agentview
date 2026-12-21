import { nativeDriver } from './driver.js';
import { nativeSettings } from './settings.js';
import type { ProviderStrategy } from '../types.js';

export const unavailable = 'Native OpenRouter is unavailable';

function missingJournal(): never {
  throw new Error('Cannot recover OpenRouter chat without its journal');
}

export const nativeStrategy: ProviderStrategy = {
  driver: (_, resume, fork, unattended) => {
    if (!resume && !fork && !unattended) return (host) => nativeDriver(host);
    throw new Error(unavailable);
  },
  verifyLimits: async () => {
    throw new Error(unavailable);
  },
  accounts: () => [],
  usage: { keys: async () => [], sample: async () => null, chatKey: () => 'openrouter' },
  transcripts: {
    path: () => null,
    list: async () => [],
    read: missingJournal,
    tail: missingJournal,
    search: async () => [],
    firstCommit: missingJournal,
    info: missingJournal,
    rename: missingJournal,
  },
  connectors: null,
  memory: async () => [],
  memoryDirs: () => [],
  resume: () => null,
  mcp: {
    probe: async () => [],
    servers: async () => ({}),
    serversFile: '',
    config: async () => [],
    def: async () => undefined,
    call: async () => ({ error: unavailable }),
  },
  settings: nativeSettings,
  modelSet: 'openrouter',
  unattended: {
    limits: () => {
      throw new Error(unavailable);
    },
  },
};
