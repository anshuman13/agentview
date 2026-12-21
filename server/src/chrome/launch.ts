import os from 'node:os';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { exec } from '../../../shared/node/exec.js';

const PROFILE = path.join(os.homedir(), '.agentview/chrome');
export const PROFILE_PORT = 9333;

export const ownProfile = () => existsSync(PROFILE);

// The Playwright MCP server that drives this Chrome, for chats and hub jobs.
export const ownChromeMcp = () => ({
  type: 'stdio' as const,
  command: 'npx',
  args: ['-y', '@playwright/mcp@latest', '--cdp-endpoint', `http://127.0.0.1:${PROFILE_PORT}`],
});

export const openMac = (label: string, args: string[]) =>
  void exec('open', args).catch((err) => console.error(`${label}:`, err.message));

export function launchProfile(...urls: string[]) {
  const args = [
    '-na',
    'Google Chrome',
    '--args',
    `--user-data-dir=${PROFILE}`,
    `--remote-debugging-port=${PROFILE_PORT}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    ...urls,
  ];
  openMac('chrome profile', args);
}
