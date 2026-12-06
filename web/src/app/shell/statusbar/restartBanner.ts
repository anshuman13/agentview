import type { RestartWait } from '../../../../../shared/protocol';

// The restarting banner: the chats a pending restart waits on, or the busy count from an older server.
export function restartText(waitingOn: RestartWait[] | undefined, busy: number): string {
  if (!waitingOn) return `Restarting AgentView when ${busy > 1 ? `${busy} chats finish` : 'the agent finishes'}`;
  if (!waitingOn.length) return 'Restarting AgentView';
  const n = waitingOn.length;
  return `Restart waits for ${n} chat${n > 1 ? 's' : ''}: ${waitingOn.map((w) => `${w.title} (${w.why})`).join(', ')}`;
}
