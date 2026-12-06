import { unattendedRules, type Unattended } from '../unattended.js';
import type { UnattendedLimits } from '../../settings.js';

const PROFILE = 'avjob';

// The rules for a Codex chat; Codex has no config folder outside the secret ones the rules already list.
export const codexRules = (worktree: string, limits: UnattendedLimits) => unattendedRules(worktree, limits, []);

// A permission profile for thread/start: read everywhere, write in the worktree, the temp folder and the extra folders, network only to the listed domains.
// Codex keeps .git read-only under a writable root. It cannot deny reads, so the secret folders stay readable.
export const codexSandbox = (u: Unattended) => ({
  approvalPolicy: 'never' as const,
  config: {
    'features.network_proxy': u.domains.length > 0,
    default_permissions: PROFILE,
    [`permissions.${PROFILE}`]: {
      filesystem: {
        ':root': 'read',
        ':workspace_roots': 'write',
        ':tmpdir': 'write',
        ...Object.fromEntries(u.allowWrite.map((d) => [d, 'write'])),
      },
      network: { enabled: u.domains.length > 0, domains: Object.fromEntries(u.domains.map((d) => [d, 'allow'])) },
    },
  },
});
