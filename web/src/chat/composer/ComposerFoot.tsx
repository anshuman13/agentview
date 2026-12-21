import { useRef } from 'react';
import { useStore } from '../../app/store';
import { interrupt } from '../chatActions';
import { Button, IconButton, Pressable, TextField, Tooltip } from '../../ui';
import { Icon } from '../../ui/Icon';
import { plural } from '../../ui/util';
import { useChatSettings, type Pick } from '../ChatSettings';
import { useCan } from '../useCan';
import { Voice, type useDictation } from './Voice';
import { keyText } from '../../app/shell/workbench/keys';
import { providerLabel, settingsLabel } from '../../../../shared/workspace/providers';
import { FolderChips } from './AddFolder';

export function useModeText() {
  const { effort, modelName, mode, review } = useChatSettings();
  const provider = useStore((s) => s.session.provider);
  const canEffort = useCan('effort');
  return settingsLabel(modelName, effort, canEffort, provider, mode, review);
}

function ModeChip({ setPick }: { setPick: (p: Pick) => void }) {
  const { modeInfo } = useChatSettings();
  const modeText = useModeText();
  return (
    <Tooltip text={`${modeInfo.detail} (Shift+Tab to switch mode, ${keyText('⇧⌘M')} to choose)`}>
      <Button
        variant="ghost"
        small
        className="cp-mode"
        onClick={(e) => setPick({ kind: 'menu', at: e.currentTarget.getBoundingClientRect() })}
      >
        <Icon name={modeInfo.icon} small />
        <span>{modeText}</span>
        <Icon name="chevron-down" small />
      </Button>
    </Tooltip>
  );
}

function AttachButton({ attach }: { attach: (list: File[]) => Promise<void> }) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <TextField
        bare
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void attach([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      <IconButton
        toolbar
        className="attach"
        icon="file-add"
        label="Add files (or paste or drop them)"
        onClick={() => picker.current?.click()}
      />
    </>
  );
}

export function SendButton({
  typed,
  shell,
  submit,
}: {
  typed: boolean;
  shell: boolean;
  submit: (stop?: boolean) => void;
}) {
  const running = useStore((s) => s.session.running);
  const steering = useStore((s) => s.session.capabilities?.steering !== false);
  const stopping = useStore((s) => s.session.stopping);
  const compacting = useStore((s) => s.session.compacting);
  const label = useStore((s) => providerLabel(s.session.provider));
  if (running && !typed) {
    return (
      <Tooltip text={stopping ? 'Stopping…' : `Stop ${label}`}>
        <Pressable
          className="cp-stop"
          aria-label={stopping ? 'Stopping' : 'Stop'}
          disabled={stopping}
          onPointerDown={(e) => e.preventDefault()}
          onClick={interrupt}
        >
          <Icon name={stopping ? 'loading' : 'debug-stop'} small spin={stopping} />
        </Pressable>
      </Tooltip>
    );
  }
  return (
    <Tooltip
      text={
        shell
          ? 'Run in the terminal (Enter)'
          : compacting
            ? 'Sends when compacting is done (Enter)'
            : running
              ? !steering
                ? 'Queue for the next turn (Enter)'
                : `Send at ${label}'s next step (Enter), stop and send (⌘Enter or hold)`
              : 'Send (Enter)'
      }
    >
      <Pressable
        className="cp-send"
        aria-label={shell ? 'Run' : 'Send'}
        disabled={!typed}
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => submit(e.metaKey || e.ctrlKey)}
        onContextMenu={(e) => {
          if (!running) return;
          e.preventDefault();
          submit(true);
        }}
      >
        <Icon name={shell ? 'terminal' : 'arrow-up'} small />
      </Pressable>
    </Tooltip>
  );
}

type FootProps = {
  uploading: number;
  typed: boolean;
  shell: boolean;
  setPick: (p: Pick) => void;
  attach: (list: File[]) => Promise<void>;
  dictate: ReturnType<typeof useDictation>;
  submit: (stop?: boolean) => void;
};

export function ComposerFoot({ uploading, typed, shell, setPick, attach, dictate, submit }: FootProps) {
  const attachments = useStore((s) => s.session.capabilities?.attachments !== false);
  return (
    <div className="cp-foot">
      <ModeChip setPick={setPick} />
      <FolderChips />
      <span className="cp-spacer" />
      {attachments && <AttachButton attach={attach} />}
      {uploading > 0 && (
        <span className="cp-hint">
          <Icon name="loading" small spin /> Uploading {plural(uploading, 'file')}…
        </span>
      )}
      <Voice onText={dictate} />
      <SendButton typed={typed} shell={shell} submit={submit} />
    </div>
  );
}
