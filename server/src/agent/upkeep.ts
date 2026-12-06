import { startSubChatScan } from './claude/sessions/subChatScan.js';
import { startSummaries } from './claude/sessions/summaries.js';

// Background passes over saved chats: linking sub-chats and writing summaries.
export function startChatUpkeep(running: () => Set<string>) {
  startSubChatScan();
  startSummaries(running);
}
