import { useEffect, useState } from 'react';
import { routerDetail, type RouterSettings, type RouterCatalog } from '../../../../../shared/workspace/openrouter';
import { fetchNative, saveNative } from './modelsApi';
import { loadAppSettings } from '../../appSettings';
import { Button, ListRow, TextField } from '../../../ui';

type View = RouterSettings & { catalog: RouterCatalog };

export function RouterPicker({ pick }: { pick?: (value?: string) => void }) {
  const [view, setView] = useState<View>();

  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  async function load(patch?: object, refresh = false) {
    setBusy(true);
    setError('');
    try {
      if (patch) {
        await saveNative(patch);

        void loadAppSettings();
      }
      const next = await fetchNative(refresh);
      setView(next);
      if (!patch && !refresh) setQuery(next.selection?.id ?? '');
    } catch {
      setError('Could not update OpenRouter. Check the model ID and refresh.');
    } finally {
      setBusy(false);
    }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: initial settings load
  useEffect(() => {
    void load();
  }, []);
  const id = query.trim();
  const { favorites, ids, model, billing, value, favorite, valid, blocked } = selection(view, id, busy);
  function change(text: string) {
    setQuery(text);
    setSelected('');
    pick?.(undefined);
  }
  return (
    <div className="st-form">
      {!pick && <KeyEditor saved={!!view?.hasKey} busy={busy} load={load} />}
      <TextField label="Search or enter a model ID" value={query} onChange={(e) => change(e.target.value)} />
      <div className="st-actions">
        <Button
          small
          disabled={busy}
          onClick={() => {
            change('');
            void load(undefined, true);
          }}
        >
          Refresh catalog
        </Button>
        <Button
          small
          disabled={!valid || busy || !view}
          onClick={() => void load({ favorites: favorite ? favorites.filter((x) => x !== id) : [...favorites, id] })}
        >
          {favorite ? 'Remove favorite' : 'Add favorite'}
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {view?.catalog.stale && <p className="st-note">Catalog unavailable. Refresh before selecting a model.</p>}
      {ids
        .filter((x) => x.toLowerCase().includes(id.toLowerCase()) && x !== id)
        .slice(0, 6)
        .map((x) => (
          <ListRow
            key={x}
            label={x}
            description={favorites.includes(x) ? 'Favorite' : undefined}
            onClick={() => change(x)}
          />
        ))}
      {valid && (
        <>
          <p className="st-note">
            {id} · {routerDetail(model?.billing ?? 'unknown', !!model?.tools, model?.context ?? null)}
          </p>
          <Button
            disabled={blocked || (!!pick && !view?.hasKey)}
            onClick={() => {
              if (pick) {
                setSelected(value);
                pick(value);
              } else void load({ selection: { id, billing } });
            }}
          >
            {{ manual: 'Accept possible charges and ', paid: 'Accept charges and ', free: '' }[billing]}
            {pick ? 'use for this chat' : 'set default'}
          </Button>
        </>
      )}
      {selected && <p className="st-note">Selected for this chat</p>}
      {!pick && view?.selection && (
        <p className="st-note">
          Default · {view.selection.id} · {view.selection.billing}
        </p>
      )}
    </div>
  );
}

function selection(view: View | undefined, id: string, busy: boolean) {
  const favorites = view?.favorites ?? [];
  const ids = [...new Set([...favorites, ...(view?.catalog.models.map((m) => m.id) ?? [])])];
  const model = view?.catalog.models.find((m) => m.id === id);
  const billing = model && model.billing !== 'unknown' ? model.billing : 'manual';
  const value = `${billing}:${id}`;
  const favorite = favorites.includes(id);
  const valid = /^[\w~.-]+\/[\w.-]+(?::[\w.-]+)*$/.test(id) && id.length <= 200;
  const blocked =
    !view ||
    view.catalog.stale ||
    !valid ||
    busy ||
    (billing === 'manual' && (id === 'openrouter/free' || id.endsWith(':free')));

  return { favorites, ids, model, billing, value, favorite, valid, blocked };
}

function KeyEditor({ saved, busy, load }: { saved: boolean; busy: boolean; load: (patch: object) => Promise<void> }) {
  const [key, setKey] = useState('');
  return (
    <>
      {' '}
      <TextField
        type="password"
        autoComplete="off"
        label="OpenRouter key"
        placeholder={saved ? 'Saved, type to replace' : 'Enter key'}
        value={key}
        onChange={(e) => setKey(e.target.value)}
      />
      <div className="st-actions">
        <Button
          small
          disabled={!key.trim() || busy}
          onClick={() => {
            void load({ key: key.trim() });
            setKey('');
          }}
        >
          Save key
        </Button>
        {saved && (
          <Button small disabled={busy} onClick={() => void load({ key: null })}>
            Remove key
          </Button>
        )}
      </div>
    </>
  );
}
