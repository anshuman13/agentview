export interface Takeover {
  // Resolves null once listening, or the listen error.
  listen: () => Promise<NodeJS.ErrnoException | null>;
  // True when another host answers on the socket.
  served: () => Promise<boolean>;
  unlink: () => void;
  // True when this process now holds the takeover lock.
  lock: () => boolean;
  unlock: () => void;
}

// Claims the host socket. False means another host has it and this one should leave before opening any chat.
// A stale socket file is only removed under the lock, so two hosts starting together cannot both unlink and listen.
export async function takeOver(t: Takeover): Promise<boolean> {
  const err = await t.listen();
  if (!err) return true;
  if (err.code !== 'EADDRINUSE' || (await t.served())) return false;
  if (!t.lock()) return false;
  try {
    // The other host may have listened and let go of the lock since the first probe.
    if (await t.served()) return false;
    try {
      t.unlink();
    } catch {
      /* the stale socket may already be gone */
    }
    return !(await t.listen());
  } finally {
    t.unlock();
  }
}
