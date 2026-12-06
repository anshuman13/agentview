import os from 'node:os';
import path from 'node:path';

// The state folder, ~/.agentview; tests point it at a temp folder through test-setup.ts.
export const STATE_DIR = process.env.AGENTVIEW_LIMITS_DIR ?? path.join(os.homedir(), '.agentview');
