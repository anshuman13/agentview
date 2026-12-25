// The lines of a Claude transcript: what a message says and when.
function messageText(o: {
  type?: string;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  message?: { content?: unknown };
}) {
  if ((o.type !== 'user' && o.type !== 'assistant') || o.isMeta || o.isCompactSummary) return '';
  const c = o.message?.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  return c
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n');
}

export function messageLine(line: string) {
  let o: Parameters<typeof messageText>[0] & { sessionId?: string; timestamp?: string };
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  const text = messageText(o).replace(/\s+/g, ' ').trim();
  if (!text || text.startsWith('<') || !o.sessionId) return null;
  return {
    sessionId: o.sessionId,
    role: o.type as 'user' | 'assistant',
    text,
    at: o.timestamp ?? '',
  };
}

export function lastMessageTime(tail: string) {
  const lines = tail.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"timestamp"')) continue;
    try {
      const e = JSON.parse(lines[i]);
      if ((e.type === 'user' || e.type === 'assistant') && e.timestamp) return Date.parse(e.timestamp) || null;
    } catch {
      // A torn or partial line is skipped.
    }
  }
  return null;
}
