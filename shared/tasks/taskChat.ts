export const taskChatPrompt = ({
  id,
  status,
  title,
  text,
  sourceUrl,
  sameProfile = false,
}: {
  id?: string | null;
  status?: string | null;
  title?: string | null;
  text?: string | null;
  sourceUrl?: string | null;
  sameProfile?: boolean;
}) =>
  [
    title,
    text,
    sourceUrl,
    id && status !== 'note' && sameProfile
      ? `AgentView task [${id}]. When the work is done, set its status to done with mcp__agentview__data_write.`
      : null,
  ]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join('\n\n');
