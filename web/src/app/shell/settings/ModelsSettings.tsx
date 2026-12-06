import { useEffect, useMemo, useState } from 'react';
import { Dialog, Button, IconButton, SegmentedControl, SettingsRow, TextField } from '../../../ui';
import type { Provider } from '../../../../../shared/protocol';
import {
  MODEL_SLOTS,
  type ModelSlot,
  type OpenRouterModels,
  type OpenRouterView,
} from '../../../../../shared/workspace/openrouter';
import { appSettings, loadAppSettings } from '../../appSettings';
import { notice } from '../../store';
import { GroupHead } from './GroupHead';
import { fetchOpenRouter, saveDefaultProvider, saveOpenRouter } from './modelsApi';

const NAME: Record<ModelSlot, string> = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable' };
const SLOT_OPTIONS = MODEL_SLOTS.map((s) => ({ value: s, label: NAME[s] }));

export function ModelsSettings({ onBack }: { onBack: () => void }) {
  const [view, setView] = useState<OpenRouterView | null>(null);
  const [key, setKey] = useState('');
  const [models, setModels] = useState<OpenRouterModels>({});
  const [main, setMain] = useState<ModelSlot>('sonnet');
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
    setModels(v.models);
    setMain(v.default);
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
  const value = !view ? '' : view.hasKey ? `Key saved · ${NAME[view.default]}` : 'Not set';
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
      {MODEL_SLOTS.map((s) => (
        <TextField
          key={s}
          label={`${NAME[s]} slot`}
          placeholder="An OpenRouter model id"
          value={models[s] ?? ''}
          onChange={(e) => setModels({ ...models, [s]: e.target.value })}
        />
      ))}
      <SettingsRow label="Default model">
        <SegmentedControl label="Default model" options={SLOT_OPTIONS} value={main} onChange={setMain} />
      </SettingsRow>
      <div className="st-actions">
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" loading={busy} onClick={save}>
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
      <SettingsRow label="OpenRouter" hint={value}>
        <Button
          small
          aria-expanded={open}
          aria-controls={open ? 'openrouter-form' : undefined}
          onClick={() => (open ? close() : setOpen(true))}
        >
          {open ? 'Close' : 'Edit'}
        </Button>
      </SettingsRow>
      {open && form}
      {codex && <SettingsRow label="Codex" hint={codex.enabled ? 'Logged in' : codex.note} />}
      {enabled.length > 1 && current ? (
        <SettingsRow label="New chats">
          <SegmentedControl label="New chats" options={choices} value={current} onChange={(id) => void pick(id)} />
        </SettingsRow>
      ) : (
        enabled[0] && <SettingsRow label="New chats" value={enabled[0].label} />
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
            Each slot is the OpenRouter model a chat gets when it asks for that Claude model. An empty slot uses the
            default one.
          </p>
        </Dialog>
      )}
    </section>
  );
}
