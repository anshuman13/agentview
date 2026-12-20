import { startAutoArchive } from './claude/sessions/autoArchive.js';
import { startSubChatScan } from './claude/sessions/subChatScan.js';
import { startSummaries } from './claude/sessions/summaries.js';

// Background passes over saved chats: binning ones idle for a week, linking sub-chats and writing summaries.
export function startChatUpkeep(
  busy: () => Set<string>,
  running: () => Set<string>,
  close: (sessionId: string) => Promise<void>,
) {
  startAutoArchive(busy, close);
  startSubChatScan();
  startSummaries(running);
}
