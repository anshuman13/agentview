import os from 'node:os';
import path from 'node:path';

// The hub's environment is read here only. ASSISTANT_DIR holds the database and its backups, as in deploy/backup.sh.
export const ASSISTANT_DIR = process.env.ASSISTANT_DIR || path.join(os.homedir(), '.agentview', 'assistant');
