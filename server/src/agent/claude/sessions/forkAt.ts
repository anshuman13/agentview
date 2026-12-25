import { forkSession, getSessionMessages, type SessionMessage } from '@anthropic-ai/claude-agent-sdk';

const texts = (m: SessionMessage): string[] => {
  const content = (m.message as { content?: unknown })?.content;
  return Array.isArray(content) ? content.filter((b) => b?.type === 'text').map((b) => String(b.text).trim()) : [];
};

type Reply = { id: string; text: string; later: number };

// A reply that came while the app ran has another id than in the transcript, so it is found by its text.
export function replyUuid(msgs: SessionMessage[], reply: Reply) {
  const uuid = reply.id.replace(/:\d+$/, '');
  if (msgs.some((m) => m.uuid === uuid)) return uuid;
  const text = reply.text.trim();
  const same = msgs.filter((m) => m.type === 'assistant' && texts(m).includes(text));
  return same.at(-1 - reply.later)?.uuid ?? null;
}

export async function forkAt(sessionId: string, cwd: string, reply: Reply | null, title: string) {
  if (!reply) return (await forkSession(sessionId, { dir: cwd, title })).sessionId;
  const upToMessageId = replyUuid(await getSessionMessages(sessionId, { dir: cwd }), reply);
  if (!upToMessageId) throw new Error('That reply is not saved yet');
  return (await forkSession(sessionId, { dir: cwd, upToMessageId, title })).sessionId;
}
