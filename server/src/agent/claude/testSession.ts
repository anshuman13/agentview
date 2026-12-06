import { AgentSession } from '../../session/session.js';
import { reopenAccount } from './accounts.js';
import { claudeDriver } from './driver.js';

// A session on a Claude driver, for tests. Its fake queries have no plan usage read, so the driver skips it;
// queryInfo.test.ts covers loadUsage.
export const claudeSession = (cwd: string, resume?: string, fork = false, account = reopenAccount(resume, cwd)) => {
  const driver = claudeDriver(cwd, { resume, fork, account });
  return new AgentSession(
    cwd,
    (host) => Object.assign(driver(host), { loadUsage: async () => undefined }),
    resume ?? null,
  );
};
