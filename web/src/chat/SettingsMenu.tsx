import { useStore } from '../app/store';
import { QuickPick } from '../ui';
import { keyText } from '../app/shell/workbench/keys';
import { ACCOUNT_LABEL } from '../../../shared/protocol';
import { copyResumeCommand, sideChat } from './chatActions';
import { useChatSettings, type Pick } from './ChatSettings';
import { useCan } from './useCan';

type Props = { pick: Pick; setPick: (p: Pick | null) => void; close: () => void };

export function SettingsMenu({ pick, setPick, close }: Props) {
  const { menu, modelName, effortName } = useChatSettings();
  const resumeCommand = useStore((s) => s.session.resumeCommand);
  const canEffort = useCan('effort');
  const sessionId = useStore((s) => s.session.sessionId);
  const account = useStore((s) => s.session.account) ?? 'main';
  const accounts = useStore((s) => s.session.accounts) ?? [];
  const act = (fn: () => void) => {
    fn();
    close();
  };
  const onPick = (v: string) => {
    if (v === 'find') return act(() => window.dispatchEvent(new Event('agentview:find')));
    if (v === 'side') return act(sideChat);
    // biome-ignore lint/style/noNonNullAssertion: the terminal item is offered only when there is a resume command
    if (v === 'terminal') return act(() => copyResumeCommand(resumeCommand!));
    setPick({ kind: v as Pick['kind'], at: pick.at });
  };
  const picker = (value: string, label: string, detail: string, disabled = false) => ({
    value,
    label,
    detail,
    picker: true,
    disabled,
  });
  const action = (value: string, label: string, detail: string) => ({ value, label, detail, picker: false });
  const groups = [
    [
      'Run',
      [
        picker('mode', 'Permission mode', menu.label),
        picker('model', 'Model', modelName),
        ...(canEffort ? [picker('effort', 'Effort', effortName)] : []),
        ...(accounts.length > 1 || account !== 'main'
          ? [picker('account', 'Claude account', ACCOUNT_LABEL[account])]
          : []),
      ],
    ],
    [
      'Chat',
      [
        action('find', 'Find in chat', 'Search the prompts and replies'),
        ...(sessionId ? [action('side', 'Side chat', `Ask in a fork beside this chat (${keyText('⌘;')})`)] : []),
        ...(resumeCommand
          ? [action('terminal', 'Continue in terminal', 'Copy the command that resumes this chat')]
          : []),
        picker('memory', 'Memory', 'Instruction and memory files'),
      ],
    ],
  ] as const;
  return (
    <QuickPick
      anchor={pick.at}
      title="Chat settings"
      items={groups.flatMap(([, rows]) => rows)}
      onPick={onPick}
      onClose={close}
    />
  );
}
