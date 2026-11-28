import type { ProviderStrategy } from '../types.js';
import { readMemory } from '../memory.js';
import { codexResume } from '../resume.js';
import { codexConnectors } from './connectors.js';
import { codexDriver } from './driver.js';
import { codexInstructionFiles } from './instructions.js';
import { codexRules, codexSandbox } from './unattended.js';
import { codexMcpCall, codexMcpConfig, codexMcpDef, codexMcpProbe, readCodexServers } from './mcp.js';
import { codexInfo, codexTranscript, renameThread } from './threads.js';
import { codexSignedIn } from './binary.js';
import { codexUsage } from './usage.js';
import { codexFirstCommit, codexList, codexRead, searchRollouts } from './transcripts.js';

export const codexStrategy: ProviderStrategy = {
  driver: (_cwd, resume, fork, unattended) => codexDriver(resume, fork, unattended),
  verifyLimits: () => Promise.resolve(),
  accounts: () => [],
  usage: {
    keys: async () => ((await codexSignedIn()) ? ['codex'] : []),
    sample: () => codexUsage(),
    chatKey: () => 'codex',
  },
  transcripts: {
    path: codexTranscript,
    list: codexList,
    read: codexRead,
    tail: async () => '',
    search: (words, max) => searchRollouts(words, max),
    firstCommit: (id) => codexFirstCommit(id),
    info: (id) => codexInfo(id),
    rename: (id, title) => renameThread(id, title),
  },
  connectors: codexConnectors,
  memory: (cwd) => readMemory(codexInstructionFiles(cwd)),
  memoryDirs: () => [],
  resume: (cwd, sessionId) => codexResume(cwd, sessionId),
  mcp: {
    probe: codexMcpProbe,
    servers: readCodexServers,
    serversFile: '~/.codex/config.toml',
    config: codexMcpConfig,
    def: codexMcpDef,
    call: codexMcpCall,
  },
  modelSet: 'codex',
  unattended: { limits: (worktree, settings) => codexSandbox(codexRules(worktree, settings)) },
};
