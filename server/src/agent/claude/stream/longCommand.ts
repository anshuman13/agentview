import type { TaskTracker } from './taskTracker.js';

const MOVE_AFTER = 5000;
// The CLI reports a foreground command once it has run this long (measured on SDK 0.3.354).
export const REPORTED_AFTER = 3000;

// Moves the command Claude waits for to the background when a message waits behind it, so the message is read now.
export class LongCommand {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private moved = new Set<string>();

  constructor(
    private tasks: TaskTracker,
    private messageWaits: () => boolean,
    private move: (toolUseId: string) => Promise<unknown>,
  ) {}

  // Called when a message starts to wait and when a command is reported.
  check() {
    clearTimeout(this.timer);
    if (!this.messageWaits()) return;
    const now = Date.now();
    let next = Infinity;
    for (const { toolUseId, startedAt = now } of this.tasks.foreground()) {
      if (this.moved.has(toolUseId)) continue;
      const left = startedAt - REPORTED_AFTER + MOVE_AFTER - now;
      if (left > 0) next = Math.min(next, left);
      else {
        this.moved.add(toolUseId);
        // Refused when the command just ended, or when background tasks are off: the message then waits for it.
        void this.move(toolUseId).catch(() => undefined);
      }
    }
    if (next < Infinity) this.timer = setTimeout(() => this.check(), next);
  }

  close() {
    clearTimeout(this.timer);
  }
}
