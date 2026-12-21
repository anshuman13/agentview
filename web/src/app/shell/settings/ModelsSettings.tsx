import { useEffect, useMemo, useState } from 'react';
import { Dialog, RadioGroup, Button, IconButton, SegmentedControl, TextField } from '../../../ui';
import type { Provider } from '../../../../../shared/protocol';
import {
  MODEL_SLOTS,
  type ModelSlot,
  type OpenRouterModels,
  type OpenRouterView,
} from '../../../../../shared/workspace/openrouter';
import { appSettings, loadAppSettings } from '../../appSettings';
import { notice } from '../../store';
import { RouterPicker } from './RouterPicker';
import { GroupHead } from './GroupHead';
import { Setting } from './settingsSearch';
import { fetchOpenRouter, saveDefaultProvider, saveOpenRouter } from './modelsApi';

const presets = {
  opus: 'openrouter/free',
  sonnet: 'prime-intellect/intellect-4:free',
  haiku: 'deepseek/deepseek-v4.1-flash',
  fable: 'mistralai/mistral-5-flash',
};
const labels: Record<string, string> = {
  [presets.opus]: 'Free Models Router',
  [presets.sonnet]: 'INTELLECT-4 · Free',
  [presets.haiku]: 'DeepSeek V4.1 Flash · Paid',
  [presets.fable]: 'Mistral 5 Flash · Paid',
};
const modelName = (id: string) => labels[id] ?? id;

function validSettings(model: string | undefined, key: string, view: OpenRouterView | null) {
  return Boolean(model?.trim() && (key.trim() || view?.hasKey));
}

function savedName(view: OpenRouterView | null) {
  if (!view) return '';
  if (!view.hasKey) return 'Not set';
  const id = view.models[view.default];
  return id ? modelName(id) : 'Key saved';
}

function ModelPicker({
  models,
  main,
  select,
}: {
  models: OpenRouterModels;
  main: ModelSlot;
  select: (models: OpenRouterModels, slot: ModelSlot) => void;
}) {
  const ids = new Set([
    ...Object.values(presets),
    ...Object.values(models)
      .map((id) => id.trim())
      .filter(Boolean),
  ]);
  const choose = (id: string) => {
    const saved = MODEL_SLOTS.find((slot) => models[slot]?.trim() === id);
    if (saved) return select(models, saved);
    const slot = MODEL_SLOTS.find((slot) => presets[slot] === id);
    if (slot) select(presets, slot);
  };
  return (
    <RadioGroup
      name="openrouter-default"
      label="Default model"
      options={Array.from(ids, (value) => ({ value, label: modelName(value) }))}
      value={models[main]?.trim()}
      onChange={choose}
    />
  );
}

export function ModelsSettings({ onBack }: { onBack: () => void }) {
  const [view, setView] = useState<OpenRouterView | null>(null);
  const [key, setKey] = useState('');
  const [models, setModels] = useState<OpenRouterModels>({});
  const [main, setMain] = useState<ModelSlot>('sonnet');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState(false);
  const codex = appSettings.use((s) => s.providers.find((p) => p.id === 'codex'));
  const providers = appSettings.use((s) => s.providers);
  const enabled = useMemo(() => providers.filter((p) => p.enabled), [providers]);
  const defaultProvider = appSettings.use((s) => s.defaultProvider);
  const current = enabled.some((p) => p.id === defaultProvider) ? defaultProvider : enabled[0]?.id;
  const load = (v: OpenRouterView) => {
    setView(v);
    const configured = Boolean(v.models[v.default]);
    setModels(configured ? v.models : presets);
    setMain(configured ? v.default : 'opus');
    setEditing(false);
    setKey('');
  };
  useEffect(() => {
    fetchOpenRouter().then(load, () => notice('Could not load the model settings'));
  }, []);
  const close = () => {
    if (view) load(view);
    setOpen(false);
  };
  const save = () => {
    setBusy(true);
    saveOpenRouter({ key, default: main, models })
      .then(
        (v) => {
          load(v);
          setOpen(false);
          notice('Model settings saved');
          void loadAppSettings();
        },
        (err) => notice(err instanceof Error ? err.message : 'Could not save'),
      )
      .finally(() => setBusy(false));
  };
  const pick = (id: Provider) =>
    saveDefaultProvider(id).then(
      (s) => appSettings.patch({ defaultProvider: s.defaultProvider ?? 'claude' }),
      (err) => notice(err instanceof Error ? err.message : 'Could not save'),
    );
  const value = savedName(view);
  const canSave = validSettings(models[main], key, view);
  const form = (
    <div className="st-form" id="openrouter-form">
      <TextField
        type="password"
        autoComplete="off"
        label="Key"
        placeholder={view?.maskedKey ? `Key saved (${view.maskedKey}), type to replace` : 'OpenRouter key'}
        value={key}
        onChange={(e) => setKey(e.target.value)}
      />
      {models === presets && view?.models[view.default] && (
        <p className="st-note">Saving will replace your saved model list with these presets.</p>
      )}
      <ModelPicker
        models={models}
        main={main}
        select={(next, slot) => {
          setModels(next);
          setMain(slot);
        }}
      />
      <div className="st-actions">
        <Button small onClick={() => setEditing(!editing)}>
          {editing ? 'Done' : 'Edit model IDs'}
        </Button>
      </div>
      {editing &&
        MODEL_SLOTS.map((slot, index) => (
          <TextField
            key={slot}
            label={`Model ${index + 1}`}
            placeholder="OpenRouter model ID"
            value={models[slot] ?? ''}
            onChange={(e) => setModels({ ...models, [slot]: e.target.value })}
          />
        ))}
      <div className="st-actions">
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={!canSave} loading={busy} onClick={save}>
          Save
        </Button>
      </div>
    </div>
  );
  const choices = enabled.map((p) => ({ value: p.id, label: p.label }));
  return (
    <section className="st-group" aria-label="Models">
      <GroupHead
        title="Models"
        onBack={onBack}
        actions={<IconButton icon="info" label="About models" onClick={() => setInfo(true)} />}
      />
      <NativeSettings />
      <Setting label="Legacy OpenRouter aliases" hint={value}>
        <Button
          small
          aria-expanded={open}
          aria-controls={open ? 'openrouter-form' : undefined}
          onClick={() => (open ? close() : setOpen(true))}
        >
          {open ? 'Close' : 'Edit'}
        </Button>
      </Setting>
      {open && form}
      {codex && <Setting label="Codex" hint={codex.enabled ? 'Logged in' : codex.note} />}
      {enabled.length > 1 && current ? (
        <Setting label="New chats">
          <SegmentedControl label="New chats" options={choices} value={current} onChange={(id) => void pick(id)} />
        </Setting>
      ) : (
        enabled[0] && <Setting label="New chats" value={enabled[0].label} />
      )}
      {info && (
        <Dialog
          size="sm"
          title="Models"
          onClose={() => setInfo(false)}
          actions={(done) => <Button onClick={done}>Close</Button>}
        >
          <p className="st-note">OpenRouter runs chats on OpenRouter models. The key stays on this Mac.</p>
          <p className="st-note">
            Choose the default for OpenRouter chats. Free Models Router picks a compatible free model for each request.
            Paid models use your OpenRouter balance.
          </p>
        </Dialog>
      )}
    </section>
  );
}

function NativeSettings() {
  const [native, setNative] = useState(false);
  return (
    <>
      {' '}
      <Setting label="OpenRouter">
        <Button small onClick={() => setNative(!native)}>
          {native ? 'Close' : 'Configure'}
        </Button>
      </Setting>
      {native && <RouterPicker />}
    </>
  );
}
