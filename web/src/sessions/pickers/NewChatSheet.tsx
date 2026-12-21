import { useMemo, useState } from 'react';
import { RouterPicker } from '../../app/shell/settings/RouterPicker';
import { appSettings } from '../../app/appSettings';
import { knownModels, recentInRepo, startChat, startModel, startProvider } from '../../app/newChat';
import { useStore } from '../../app/store';
import { Dialog, Button, FilterChip, ListRow, SectionHeader, Select } from '../../ui';
import { Icon } from '../../ui/Icon';
import { START_MODES, checkedModel, newestModels } from '../../../../shared/workspace/providers';
import type { Provider } from '../../../../shared/protocol';
import { UNTITLED } from '../../../../shared/util';
import { dirChoices, rootLookup, since, useWorkspace } from './folders';
import { openChat } from '../openChat';

// The sheet behind the new chat buttons (Android NewChatSheet): the repo when none is given (the open chat's first), and the model, which starts on the last one used, else the provider's default (its first model, which the chat gets when none is sent).
export function NewChatSheet({ repo: fixed, onClose }: { repo?: string; onClose: () => void }) {
  const cwd = useStore((s) => s.session.cwd);
  const live = useStore((s) => s.live);
  const providers = appSettings.use((s) => s.providers);
  const defaultProvider = appSettings.use((s) => s.defaultProvider);
  const { folders, chats } = useWorkspace(null);
  const dirs = useMemo(() => dirChoices(folders, cwd), [folders, cwd]);
  const [start, setStart] = useState(START_MODES[0]);
  const [provider, setProvider] = useState<Provider>(() => startProvider(defaultProvider, providers));
  const [router, setRouter] = useState<string>();
  const [model, setModel] = useState(() => startModel(provider));
  const [picked, setPicked] = useState<string>();
  const repo = fixed ?? picked ?? dirs[0]?.cwd;
  const models = newestModels(knownModels(provider), model);
  const checked = checkedModel(models, model);
  const recent = recentInRepo(
    chats,
    live.map((c) => rootLookup(chats)(c.sessionId)),
    repo,
  );
  const go = () => {
    startChat({ cwd: repo, provider, ...(provider === 'openrouter' ? { model: router } : model && { model }) }, start);
    onClose();
  };
  const resume = (sessionId: string) => {
    openChat({ sessionId });
    onClose();
  };
  return (
    <Dialog bare title="New chat" onClose={onClose}>
      <SectionHeader label="Start as" />
      <div className="ui-group">
        <div className="ui-fields">
          <div className="gl-chips">
            {START_MODES.filter((m) => provider !== 'openrouter' || !m.build).map((m) => (
              <FilterChip key={m.label} on={m === start} onClick={() => setStart(m)}>
                {m.label}
              </FilterChip>
            ))}
          </div>
        </div>
      </div>
      {providers.filter((p) => p.enabled).length > 1 && (
        <>
          <SectionHeader label="Provider" />
          <div className="ui-group">
            <div className="ui-fields">
              <div className="gl-chips">
                {providers.map((p) => (
                  <FilterChip
                    key={p.id}
                    on={p.id === provider}
                    disabled={!p.enabled}
                    onClick={() => {
                      if (p.id === 'openrouter' && start.build) setStart(START_MODES[0]);
                      setRouter(undefined);
                      setProvider(p.id);
                      setModel(startModel(p.id));
                    }}
                  >
                    {p.label}
                  </FilterChip>
                ))}
              </div>
              {providers
                .filter((p) => !p.enabled && p.note)
                .map((p) => (
                  <div key={p.id} className="gl-note">{`${p.label}: ${p.note}`}</div>
                ))}
            </div>
          </div>
        </>
      )}
      {!fixed && (
        <>
          <SectionHeader label="Repo" />
          <div className="ui-group">
            <label className="as-date-row">
              <Icon name="repo" />
              <span>Repo</span>
              <em>{dirs.find((d) => d.cwd === repo)?.name}</em>
              <Icon name="chevron-right" small />
              <Select bare aria-label="Repo" value={repo} onChange={(e) => setPicked(e.target.value)}>
                {dirs.map((d) => (
                  <option key={d.cwd} value={d.cwd}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </label>
          </div>
        </>
      )}
      {recent.length > 0 && (
        <>
          <SectionHeader label="Continue" />
          <div className="ui-group">
            {recent.map((s) => (
              <ListRow
                size="nav"
                key={s.sessionId}
                icon={<Icon name="history" />}
                label={s.title.trim() || UNTITLED}
                description={since(s.lastModified)}
                onClick={() => resume(s.sessionId)}
                tabIndex={0}
              />
            ))}
          </div>
        </>
      )}
      {provider === 'openrouter' ? (
        <RouterPicker pick={setRouter} />
      ) : (
        models.length > 0 && (
          <>
            <SectionHeader label="Model" />
            <div className="ui-group">
              <div className="ui-fields">
                <div className="gl-chips">
                  {models.map((m) => (
                    <FilterChip key={m.value} on={m.value === checked} onClick={() => setModel(m.value)}>
                      {m.displayName || m.value}
                    </FilterChip>
                  ))}
                </div>
              </div>
            </div>
          </>
        )
      )}
      <div className="gl-actions">
        <Button variant="primary" disabled={provider === 'openrouter' && !router} onClick={go}>
          Start
        </Button>
      </div>
    </Dialog>
  );
}
