import { useState } from 'react';
import { useStore } from '../app/store';
import { setAccount, setEffort, setMode, setModel } from './chatActions';
import { QuickPick } from '../ui';
import { ACCOUNT_LABEL, ACCOUNT_NOTE, EFFORT_NOTE } from '../../../shared/protocol';
import { modelRow, modeSteps, newestModels } from '../../../shared/workspace/providers';
import { effortChoices } from './capabilitiesLogic';
import { useChatSettings, type Pick } from './ChatSettings';
import { rememberModel } from '../app/newChat';

const OLDER = '\0older';

type Props = { pick: Pick; close: () => void };

export function ModelPick({ pick, close }: Props) {
  const { model, models } = useChatSettings();
  const provider = useStore((s) => s.session.provider);
  const [all, setAll] = useState(false);
  const row = modelRow(models, model);
  const newest = newestModels(models, row);
  const more = all ? 0 : models.length - newest.length;
  return (
    <QuickPick
      anchor={pick.at}
      title="Select model"
      current={row}
      items={[
        ...(more ? newest : models).map((m) => ({ value: m.value, label: m.displayName, detail: m.description })),
        ...(more ? [{ value: OLDER, label: 'Older models', detail: `${more} more` }] : []),
      ]}
      onPick={(v) => {
        if (v === OLDER) return setAll(true);
        rememberModel(provider, v);
        setModel(v);
        close();
      }}
      onClose={close}
    />
  );
}

export function EffortPick({ pick, close }: Props) {
  const { effort, model, models } = useChatSettings();
  return (
    <QuickPick
      anchor={pick.at}
      title="Select effort"
      note={EFFORT_NOTE}
      current={effort}
      items={effortChoices(models, model)}
      onPick={(v) => {
        setEffort(v);
        close();
      }}
      onClose={close}
    />
  );
}

export function AccountPick({ pick, close }: Props) {
  const account = useStore((s) => s.session.account) ?? 'main';
  const accounts = useStore((s) => s.session.accounts) ?? [];
  return (
    <QuickPick
      anchor={pick.at}
      title="Select Claude account"
      current={account}
      items={accounts.map((a) => ({ value: a, label: ACCOUNT_LABEL[a], detail: ACCOUNT_NOTE[a] }))}
      onPick={(v) => {
        setAccount(v);
        close();
      }}
      onClose={close}
    />
  );
}

export function ModePick({ pick, close }: Props) {
  const { mode, review, menu } = useChatSettings();
  return (
    <QuickPick
      anchor={pick.at}
      title="Permission mode"
      current={menu.checked}
      items={menu.list}
      onPick={(v) => {
        setMode(modeSteps(mode, review, v));
        close();
      }}
      onClose={close}
    />
  );
}
