import { useState } from 'react';
import { useStore } from '../../../app/store';
import { forkWithDraft } from '../../../app/newChat';
import { insertText, rewindFiles } from '../../chatActions';
import { fetchRewindPreview } from '../../chatApi';
import { useCan } from '../../useCan';
import { Confirm, IconButton, Pressable, Tooltip } from '../../../ui';
import { providerLabel } from '../../../../../shared/workspace/providers';
import type { RewindPreview } from '../../../../../shared/protocol';
import { RESTORE_LABEL, restorePlan, rewindTotal, type RestoreChoice, type Rewind } from './steps';

const DETAIL: Record<RestoreChoice, (label: string, first: string) => string> = {
  code: (label, first) =>
    `Puts every file ${label} changed back to how it was before "${first}" and puts that prompt back in the composer. Edits from later turns are undone too; the conversation stays.`,
  conversation: (_, first) =>
    `Opens a new chat from before "${first}" with that prompt in its composer. Files stay as they are and this chat stays as it is.`,
  both: (label, first) =>
    `Puts every file ${label} changed back to how it was before "${first}" and opens a new chat from before that prompt with it in the composer. This chat stays as it is.`,
};

function RewindFiles({ files, insertions, deletions }: { files: string[]; insertions: number; deletions: number }) {
  return (
    <div className="rewind-files">
      {files.map((f) => (
        <Tooltip key={f} text={f}>
          <div className="rewind-file">{f}</div>
        </Tooltip>
      ))}
      <div className="rewind-total">
        {rewindTotal(files.length)} <span className="add">+{insertions}</span> <span className="del">−{deletions}</span>
      </div>
    </div>
  );
}

function RewindDialog({
  rewind: { id, prompt, before },
  preview,
  onClose,
}: {
  rewind: Rewind;
  preview: RewindPreview | null;
  onClose: () => void;
}) {
  const label = useStore((s) => providerLabel(s.session.provider));
  const canFork = useCan('forkAt');
  const [choice, setChoice] = useState<RestoreChoice>('code');
  const plan = restorePlan(choice, canFork, !!before);
  const first = prompt.split('\n')[0].slice(0, 80);
  return (
    <Confirm
      title="Rewind to this message?"
      detail={DETAIL[plan.fork ? (plan.files ? 'both' : 'conversation') : 'code'](label, first)}
      body={
        <>
          {plan.choices.length > 1 && (
            <div className="rewind-restore" role="radiogroup" aria-label="Restore">
              {plan.choices.map((c) => (
                <Pressable
                  key={c}
                  role="radio"
                  aria-checked={choice === c}
                  className={choice === c ? 'on' : ''}
                  onClick={() => setChoice(c)}
                >
                  {RESTORE_LABEL[c]}
                </Pressable>
              ))}
            </div>
          )}
          {preview && 'files' in preview && plan.files && <RewindFiles {...preview} />}
        </>
      }
      {...(preview &&
        plan.files &&
        ('error' in preview ? { warning: preview.error } : preview.note && { warning: preview.note }))}
      action="Rewind"
      icon="discard"
      run={async () => {
        if (plan.files) rewindFiles(id);
        if (plan.fork && before) forkWithDraft(before, prompt);
        else insertText(prompt);
      }}
      onClose={onClose}
    />
  );
}

export function RewindLink({ rewind }: { rewind: Rewind }) {
  const [preview, setPreview] = useState<RewindPreview | null | undefined>(undefined);
  const open = async () => setPreview(await fetchRewindPreview(rewind.id).catch(() => null));
  return (
    <>
      <IconButton icon="discard" label="Rewind files" onClick={() => void open()} />
      {preview !== undefined && (
        <RewindDialog rewind={rewind} preview={preview} onClose={() => setPreview(undefined)} />
      )}
    </>
  );
}
