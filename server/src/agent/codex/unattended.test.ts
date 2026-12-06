import { describe, expect, it } from 'bun:test';
import { codexSandbox } from './unattended.js';

describe('codexSandbox', () => {
  it('writes in the worktree, temp and extra folders and reaches only the listed domains', () => {
    const s = codexSandbox({ worktree: '/w/job', allowWrite: ['/extra'], domains: ['pypi.org'], denyRead: [] });
    expect<unknown>(s).toEqual({
      approvalPolicy: 'never',
      config: {
        'features.network_proxy': true,
        default_permissions: 'avjob',
        'permissions.avjob': {
          filesystem: { ':root': 'read', ':workspace_roots': 'write', ':tmpdir': 'write', '/extra': 'write' },
          network: { enabled: true, domains: { 'pypi.org': 'allow' } },
        },
      },
    });
  });
  it('turns the network off when no domain is listed', () => {
    const s = codexSandbox({ worktree: '/w/job', allowWrite: [], domains: [], denyRead: [] });
    expect(s.config['features.network_proxy']).toBe(false);
    expect(s.config['permissions.avjob'].network).toEqual({ enabled: false, domains: {} });
  });
});
