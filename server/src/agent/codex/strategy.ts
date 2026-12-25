import type { ProviderStrategy } from '../types.js';
import { readMemory } from '../memory.js';
import { codexResume } from '../resume.js';
import { codexConnectors } from './connectors.js';
import { codexDriver } from './driver.js';
import { codexInstructionFiles } from './instructions.js';
import { codexRules, codexSandbox } from './unattended.js';
import { codexMcpConfig, codexMcpDef, codexMcpProbe, readCodexServers } from './mcp.js';
import { codexInfo, codexTranscript, renameThread } from './threads.js';
import { codexBin, codexSignedIn, codexUsed, forgetCodexLogin, NOT_SIGNED_IN } from './binary.js';
import { codexUsage } from './usage.js';
import { codexFirstCommit, codexList, codexOutput, codexRead, codexRemove, searchRollouts } from './transcripts.js';

export const codexStrategy: ProviderStrategy = {
  driver: (_cwd, resume, fork, unattended) => codexDriver(resume, fork, unattended),
  verifyLimits: async () => {
    // biome-ignore lint/style/noProcessEnv: prevent API credentials from overriding the plan login
    if (process.env.OPENAI_API_KEY || process.env.CODEX_API_KEY) throw new Error('Conflicting Codex credentials');
    if (!(await codexSignedIn())) throw new Error(NOT_SIGNED_IN);
  },
  accounts: () => [],
  logins: async () => {
    const lost = () => (codexUsed() ? 'lost' : 'none');
    const run = { cmd: [codexBin(), 'login', '--device-auth'], paste: false, done: forgetCodexLogin };
    return [{ id: 'codex', name: 'Codex', state: (await codexSignedIn()) ? 'in' : lost(), run }];
  },
  usage: {
    keys: async () => ((await codexSignedIn()) ? ['codex'] : []),
    sample: () => codexUsage(),
    chatKey: () => 'codex',
  },
  transcripts: {
    path: codexTranscript,
    list: codexList,
    read: codexRead,
    output: codexOutput,
    tail: async () => '',
    search: (words, max) => searchRollouts(words, max),
    firstCommit: (id) => codexFirstCommit(id),
    info: (id) => codexInfo(id),
    rename: (id, title) => renameThread(id, title),
    remove: codexRemove,
  },
  connectors: codexConnectors,
  memory: (cwd) => readMemory(codexInstructionFiles(cwd)),
  memoryDirs: () => [],
  memoryFolders: async () => [],
  resume: (cwd, sessionId) => codexResume(cwd, sessionId),
  mcp: {
    probe: codexMcpProbe,
    servers: readCodexServers,
    serversFile: '~/.codex/config.toml',
    config: codexMcpConfig,
    def: codexMcpDef,
  },
  modelSet: 'codex',
  unattended: { limits: (worktree, settings) => codexSandbox(codexRules(worktree, settings)) },
};
