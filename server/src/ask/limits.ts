const HOUR = 60 * 60 * 1000;
export const MAX_RUNNING = 2;

export type Slot = { ok: true; release: () => void } | { ok: false; error: string };

// In-memory ask limits: at most 2 running at once (no queue) and `perHour` accepted asks in any rolling hour.
// Rejected asks do not count. Both reset with the server.
export function askLimits() {
  let running = 0;
  let accepted: number[] = [];
  return {
    acquire(perHour: number, now = Date.now()): Slot {
      accepted = accepted.filter((t) => now - t < HOUR);
      if (running >= MAX_RUNNING) return { ok: false, error: `Busy: ${MAX_RUNNING} asks running` };
      if (accepted.length >= perHour) {
        const oldest = accepted[accepted.length - perHour] ?? now;
        const minutes = Math.max(1, Math.ceil((oldest + HOUR - now) / 60_000));
        return { ok: false, error: `Limit: ${perHour} asks per hour, next slot in ${minutes} min` };
      }
      running++;
      accepted.push(now);
      let released = false;
      return {
        ok: true,
        release: () => {
          if (released) return;
          released = true;
          running--;
        },
      };
    },
  };
}

export type AskLimits = ReturnType<typeof askLimits>;
