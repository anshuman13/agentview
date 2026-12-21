const DONE_KEEP_MS = 60 * 86400_000;

export const doneCutoff = (now: number) => now - DONE_KEEP_MS;
