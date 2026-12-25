import type { Account } from '../../../../shared/protocol.js';
import type { ProviderStrategy, Transcripts } from '../types.js';
import {
  assertSubscriptionAccount,
  reopenAccount,
  assertSubscriptionEnv,
  chatAccount,
  liveUsage,
  loggedInAccounts,
  rememberAccount,
  verifyLimit,
} from './accounts.js';
import { backfillOnce } from './sessions/backfill.js';
import { claudeTranscript } from './sessions/chatMentions.js';
import { claudeDriver } from './driver.js';
import { allowedServers, configDef, connectorGroups, connectorStatus, mcpConfig, mcpProbe } from './mcp/mcp.js';
import { chatMemory, memoryDirs, memoryFolders } from './memory.js';
import { firstCommit, savedEvents, savedOutput } from './sessions/savedChat.js';
import { searchMessages } from './sessions/search.js';
import { searchPacked } from './sessions/packed.js';
import { newestHits } from '../transcriptText.js';
import { fileTail, listSessions, renameClaude, savedSession, sessionInfo } from './sessions/sessions.js';
import { loadOpenRouter, openRouterView, saveOpenRouter } from './openrouter.js';
import type { RawUsage } from '../../usage/store.js';
import { claudeLogins } from './signIn.js';
import { removeClaude } from './sessions/remove.js';
import { claudeRules, sandboxOf } from './unattended.js';
import { claudeResume } from '../resume.js';
import { accountLabels } from '../../settings.js';

// One store for Claude and OpenRouter, so cross-provider callers see each chat once.
// Hoisted, since the registry builds the strategies while this module is still loading.
var shared: Transcripts | undefined;
function claudeTranscripts(): Transcripts {
  shared ??= {
    path: claudeTranscript,
    list: async () => (await listSessions({ limit: 1000 })).map((x) => savedSession(x)),
    read: (id) => savedEvents(id),
    output: (id, toolUseId) => savedOutput(id, toolUseId),
    tail: (id) => fileTail(claudeTranscript(id)),
    search: async (words, max) =>
      newestHits(
        (await Promise.all([searchMessages(words.join(' '), undefined, max), searchPacked(words, max)])).flat(),
        max,
      ),
    firstCommit: (id) => firstCommit(id),
    info: (id) => sessionInfo(id),
    rename: (id, title) => renameClaude(id, title),
    remove: (id) => removeClaude(id),
  };
  return shared;
}

// Claude, or OpenRouter through the same Claude Code driver and transcript store.
export function claudeStrategy({ openrouter = false } = {}): ProviderStrategy {
  return {
    driver: openrouter
      ? (cwd, resume, fork, unattended) => claudeDriver(cwd, { resume, fork, openrouter: true, unattended })
      : (cwd, resume, fork, unattended, account) =>
          claudeDriver(cwd, { resume, fork, unattended, account, pinned: account != null }),
    verifyLimits: async (cwd, resume, account) => {
      if (openrouter) {
        if (!loadOpenRouter()) throw new Error('Missing legacy OpenRouter settings');
        return;
      }
      assertSubscriptionEnv();
      assertSubscriptionAccount(account ?? reopenAccount(resume, cwd));
      await Promise.all(loggedInAccounts().map((a) => verifyLimit(a)));
    },
    accounts: openrouter ? () => [] : () => loggedInAccounts(),
    logins: async () => (openrouter ? [] : await claudeLogins()),
    rememberAccount: (id, a) => rememberAccount(id, a),
    usage: openrouter
      ? { keys: async () => [], sample: async () => null, chatKey: () => 'openrouter' }
      : {
          keys: async () => loggedInAccounts(),
          sample: (key) => liveUsage(key as Account) as Promise<RawUsage>,
          chatKey: (id) => (id && chatAccount(id)) || loggedInAccounts()[0],
          backfill: () => backfillOnce(),
        },
    ...(openrouter && { settings: { view: () => openRouterView(), save: (body) => saveOpenRouter(body) } }),
    transcripts: claudeTranscripts(),
    // claude.ai connectors are switched on and signed in on claude.ai, so only the list is served here.
    connectors: openrouter
      ? null
      : {
          list: async (refresh) => connectorGroups(await connectorStatus(refresh), accountLabels()),
          toggle: async () => false,
          signIn: async () => null,
        },
    memory: (cwd) => chatMemory(cwd),
    memoryDirs: (cwd) => memoryDirs(cwd),
    memoryFolders: () => memoryFolders(),
    // Read at call time: the registry calls this while the import cycle may not have run resume.ts yet.
    resume: openrouter ? () => null : (cwd, id, account) => claudeResume(cwd, id, account),
    mcp: {
      probe: mcpProbe,
      servers: allowedServers,
      serversFile: '~/.claude.json',
      config: mcpConfig,
      def: configDef,
    },
    modelSet: 'claude',
    unattended: { limits: (worktree, settings) => ({ sandbox: sandboxOf(claudeRules(worktree, settings)) }) },
  };
}
