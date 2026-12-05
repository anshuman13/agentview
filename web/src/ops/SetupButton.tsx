import { useStore } from '../app/store';
import { DlButton } from '../ui';
import { askChat } from '../chat/chatActions';
import { providerLabel } from '../../../shared/providers';
import { setupPrompt, type SetupKind } from '../../../shared/setupPrompt';

// The one action of a setup empty state: asks the chat on screen to do the setup.
export function SetupButton({ kind, repo, mcpCommand = '' }: { kind: SetupKind; repo?: string; mcpCommand?: string }) {
  const provider = useStore((s) => s.session.provider);
  const cwd = useStore((s) => s.session.cwd);
  return <DlButton variant="primary" onClick={() => askChat(setupPrompt(kind, repo ?? cwd.split('/').pop() ?? '', mcpCommand))}>Set up with {providerLabel(provider)}</DlButton>;
}
