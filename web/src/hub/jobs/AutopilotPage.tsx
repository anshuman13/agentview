import { useEffect, useState } from 'react';
import { useAssistantStore, useAssistantTable } from '../data';
import type { AutopilotReply, AutopilotState } from '../data/store';
import type { AutopilotConfig } from '../../../../shared/hub/types';
import {
  ApprovalCard,
  Badge,
  type BadgeSpec,
  Dialog,
  Button,
  IconButton,
  FilterChip,
  ListRow,
  SectionHeader,
  ShowAll,
  Switch,
  TextField,
  toast,
  useReturnFocus,
  PageHeader,
} from '../../ui';
import { Icon } from '../../ui/Icon';
import { openTask, setView, useEscapeBack } from '../view';
import { focusRowOnReturn } from './Autopilot';
import { activityValue, awayValue, coversValue, day, modelValue, neverValue, spendLine, when } from './autopilotRows';

const SEEN: Record<string, BadgeSpec> = {
  held: { status: 'waiting', label: 'Held', reason: 'Waiting for you' },
  sent: { status: 'sent' },
  dry: { status: 'skipped', reason: 'Would have sent' },
  error: { status: 'failed' },
  skipped: { status: 'skipped' },
};

type Which = 'info' | 'away' | 'covers' | 'never' | 'model' | 'activity';

// A dry run's reply as an approval card while its ask is still open: Send posts the exact text for real, Not now skips the ask.
function DryRun({ reply, onDone }: { reply: AutopilotReply; onDone: (id: string) => void }) {
  const store = useAssistantStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (go: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError('');
    try {
      await go();
      toast(done);
      onDone(reply.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <ApprovalCard
      title={`Would have sent · ${when(reply.at)}`}
      facts={[{ label: 'To', value: `${reply.who ?? 'Someone'}${reply.chat ? ` · ${reply.chat}` : ''}` }]}
      text={reply.text ?? ''}
      act="Send"
      busy={busy}
      error={error}
      onAct={(t) => void run(() => store.sendReply(reply.id, t !== reply.text, t), 'Reply sent')}
      onNotNow={() => void run(() => store.skipAsk(reply.id), 'Skipped, no reply sent')}
    />
  );
}

// Today's replies with what was done, the first 5 until all are asked for, and what the hub's Claude cost.
function ActivitySheet({ state, onClose }: { state: AutopilotState; onClose: () => void }) {
  const items = useAssistantTable('items');
  const [all, setAll] = useState(false);
  // A held reply whose ask I closed or dismissed is no longer waiting on me.
  const seen = (r: AutopilotReply): BadgeSpec => {
    const item = r.status === 'held' ? items.find((i) => i.id === r.id && i.source === 'slack') : null;
    return item && item.status !== 'suggested' && item.status !== 'open'
      ? item.status === 'dismissed'
        ? { status: 'skipped', reason: 'Dismissed' }
        : { status: 'done', reason: 'Closed' }
      : (SEEN[r.status] ?? { status: 'skipped', reason: r.status });
  };
  const askRow = (r: AutopilotReply) =>
    items.find((i) => i.id === r.id) ?? items.find((i) => !!r.url && i.source_url === r.url);
  const openAsk = (r: AutopilotReply) => {
    const row = askRow(r);
    if (row) openTask(row);
    else if (r.url) window.open(r.url, '_blank', 'noreferrer');
  };
  const [handled, setHandled] = useState<string[]>([]);
  const dry = state.replies.filter(
    (r) =>
      r.status === 'dry' &&
      r.text &&
      !handled.includes(r.id) &&
      items.some((i) => i.id === r.id && (i.status === 'open' || i.status === 'suggested')),
  );
  const replies = all ? state.replies : state.replies.slice(0, 5);
  const spend = spendLine(state);
  return (
    <Dialog bare title="Activity" onClose={onClose}>
      {dry.length > 0 && (
        <>
          <SectionHeader label="Dry runs" count={dry.length} />
          <div className="jb-fields">
            {dry.map((r) => (
              <DryRun key={r.id} reply={r} onDone={(id) => setHandled([...handled, id])} />
            ))}
          </div>
        </>
      )}
      {replies.length > 0 && (
        <>
          <SectionHeader label="Seen" count={state.replies.length} />
          <div className="as-group">
            {replies.map((r) => {
              const props = {
                label: `${r.who}${r.chat ? ` · ${r.chat}` : ''}`,
                trailing: <Badge {...seen(r)} />,
                description: r.text ? `${when(r.at)} · ${r.text}` : when(r.at),
              };
              return askRow(r) || r.url ? (
                <ListRow size="nav" key={r.id} {...props} onClick={() => openAsk(r)} tabIndex={0} />
              ) : (
                <ListRow size="nav" key={r.id} {...props} />
              );
            })}
            {!all && state.replies.length > 5 && (
              <div className="jb-fields">
                <ShowAll count={state.replies.length} onClick={() => setAll(true)} />
              </div>
            )}
          </div>
        </>
      )}
      {spend && <ListRow size="nav" className="jb-wrap" label="Spend" description={spend} />}
    </Dialog>
  );
}

// Reading and drafting is the main setting; sending on its own is a beta behind Auto send, with its settings under it.
function SettingRows({
  state,
  onOpen,
  onToggle,
}: {
  state: AutopilotState;
  onOpen: (which: Which) => void;
  onToggle: (key: 'auto_send' | 'dry_run', on: boolean) => void;
}) {
  const setting = (which: Which, title: string, meta: string) => (
    <ListRow
      size="nav"
      label={title}
      description={meta}
      trailing={<Icon name="chevron-right" small />}
      onClick={() => onOpen(which)}
      tabIndex={0}
    />
  );
  const auto = !!state.config.auto_send;
  return (
    <div className="ui-group">
      {setting('covers', 'Covers', coversValue(state))}
      {setting('activity', 'Activity', activityValue(state))}
      <ListRow
        size="nav"
        label="Auto send (beta)"
        description={auto ? 'Sends replies itself while away' : 'Off: every draft waits for you'}
        trailing={
          <Switch
            checked={auto}
            aria-label="Auto send (beta)"
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              onToggle('auto_send', on);
            }}
          />
        }
      />
      {auto && setting('away', 'Away', awayValue(state))}
      {auto && setting('never', 'Never answers', neverValue(state))}
      {auto && setting('model', 'Model', modelValue(state))}
      {auto && (
        <ListRow
          size="nav"
          label="Dry run"
          trailing={
            <Switch
              checked={state.config.dry_run}
              aria-label="Dry run"
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                onToggle('dry_run', on);
              }}
            />
          }
        />
      )}
    </div>
  );
}

// The settings of replying on my behalf in Slack: one row per setting, each opening a sheet with just its fields.
export function AutopilotPage() {
  const store = useAssistantStore();
  const [state, setState] = useState<AutopilotState | null>(null);
  const [error, setError] = useState('');
  const [sheet, setSheet] = useState<Which | null>(null);
  const [form, setForm] = useState({ from: '', to: '', backup: '', note: '', escalate: '', manager: '' });
  const load = (p: Promise<AutopilotState>) =>
    p
      .then((s) => {
        setState(s);
        setForm({ ...s.config.away, escalate: s.config.escalate.join(', '), manager: s.config.manager ?? '' });
        setError('');
      })
      .catch((err) => setError((err as Error).message));
  useEffect(() => void load(store.autopilot()), [store]);
  const save = (patch: Partial<AutopilotConfig>) => load(store.autopilot(patch));
  const saveForm = () => {
    const { escalate, manager, ...a } = form;
    const c = state?.config;
    if (
      !c ||
      (JSON.stringify(a) === JSON.stringify(c.away) &&
        escalate === c.escalate.join(', ') &&
        manager === (c.manager ?? ''))
    )
      return;
    void save({
      away: a,
      escalate: escalate
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
      manager,
    });
  };
  const close = () => {
    saveForm();
    setSheet(null);
  };
  const back = () => {
    focusRowOnReturn();
    setView({ open: null });
  };
  useEscapeBack(sheet ? () => {} : back);
  useReturnFocus(!!sheet);
  const c = state?.config;
  const toggleChannel = (name: string) => {
    if (!state) return;
    const on = state.covered.includes(name);
    void save({ channels: on ? state.covered.filter((n) => n !== name) : [...state.covered, name] });
  };
  const field = (key: keyof typeof form, label: string, placeholder: string) => (
    <TextField
      bare
      aria-label={label}
      placeholder={placeholder}
      value={form[key]}
      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      onBlur={saveForm}
    />
  );
  return (
    <div className="wk narrow">
      <PageHeader
        lead={<IconButton icon="arrow-left" label="Back" onClick={back} />}
        title="Reply for me in Slack"
        actions={<IconButton icon="info" label="How it works" onClick={() => setSheet('info')} />}
      />
      <div className="wk-scroll">
        <div className="mt-page">
          {error && (
            <div className="ui-group">
              <ListRow size="nav" label="Could not load or save" description={error} />
            </div>
          )}
          {state && <SettingRows state={state} onOpen={setSheet} onToggle={(key, on) => void save({ [key]: on })} />}
        </div>
      </div>
      {state && c && sheet === 'info' && (
        <Dialog bare title="How it works" onClose={close}>
          <ListRow
            size="nav"
            className="jb-wrap"
            label="How it works"
            description={
              c.auto_send && c.away.from && c.away.to ? (
                <>
                  <span>{`From ${day(c.away.from)} to ${day(c.away.to)} it answers simple questions itself when the thread or your wiki has the answer, and sends one holding note${c.away.backup ? `, naming ${c.away.backup}` : ''}.`}</span>
                  <br />
                  <span>Urgent asks and people on the never-answer list always come to you.</span>
                </>
              ) : (
                <>
                  <span>Each ask gets a draft. Send, Edit or Skip it from the Reply queue or the push.</span>
                  <br />
                  <span>Nothing goes out on its own.</span>
                </>
              )
            }
          />
          <div className="jb-fields">
            <Button onClick={() => setView({ list: 'today', open: null, person: null })}>Open the Reply queue</Button>
          </div>
        </Dialog>
      )}
      {state && c && sheet === 'away' && (
        <Dialog bare title="Away" onClose={close}>
          <SectionHeader label="Away" />
          <div className="jb-fields">
            <div className="jb-when">
              <TextField
                bare
                type="date"
                aria-label="Away from"
                value={form.from}
                onChange={(e) => setForm({ ...form, from: e.target.value })}
                onBlur={saveForm}
              />
              <span>to</span>
              <TextField
                bare
                type="date"
                aria-label="Away to"
                value={form.to}
                onChange={(e) => setForm({ ...form, to: e.target.value })}
                onBlur={saveForm}
              />
            </div>
            {field('backup', 'Backup', 'Who covers while you are away')}
            {field('note', 'Away note', 'Extra line for the holding note')}
          </div>
        </Dialog>
      )}
      {state && c && sheet === 'covers' && (
        <Dialog bare title="Covers" onClose={close}>
          <SectionHeader label="Covers" />
          <div className="jb-fields" role="group" aria-label="Covers">
            <FilterChip on={c.dms} aria-pressed={c.dms} onClick={() => void save({ dms: !c.dms })}>
              DMs
            </FilterChip>
            {state.watched.map((n) => (
              <FilterChip
                key={n}
                on={state.covered.includes(n)}
                aria-pressed={state.covered.includes(n)}
                onClick={() => toggleChannel(n)}
              >
                #{n}
              </FilterChip>
            ))}
          </div>
        </Dialog>
      )}
      {state && c && sheet === 'never' && (
        <Dialog bare title="Never answers" onClose={close}>
          <SectionHeader label="Never answers" />
          <div className="jb-fields">
            {field('manager', 'Manager', 'Your manager, name or Slack user id')}
            {field('escalate', 'Never answer', 'Names or Slack user ids, comma separated')}
          </div>
        </Dialog>
      )}
      {state && c && sheet === 'model' && (
        <Dialog bare title="Model" onClose={close}>
          <SectionHeader label="Model" />
          <div className="jb-fields" role="group" aria-label="Draft model">
            {(['sonnet', 'opus'] as const).map((m) => (
              <FilterChip
                key={m}
                on={c.model === m}
                aria-pressed={c.model === m}
                onClick={() => {
                  if (c.model !== m) void save({ model: m });
                }}
              >
                {m === 'opus' ? 'Opus' : 'Sonnet'}
              </FilterChip>
            ))}
          </div>
        </Dialog>
      )}
      {state && sheet === 'activity' && <ActivitySheet state={state} onClose={close} />}
    </div>
  );
}
