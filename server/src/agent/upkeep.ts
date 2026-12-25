import { startAutoArchive } from './claude/sessions/autoArchive.js';
import { startSubChatScan } from './claude/sessions/subChatScan.js';
import { startSummaries } from './claude/sessions/summaries.js';

export function startChatUpkeep(
  busy: () => Set<string>,
  running: () => Set<string>,
  close: (sessionId: string) => Promise<void>,
  clean: () => void,
) {
  startAutoArchive(busy, close, clean);
  startSubChatScan();
  startSummaries(running);
}
