import { appSettings } from '../appSettings';
import { track } from '../featureUse';
import { getState, notice, send, setUi } from '../store';
import { toggleNotify } from '../runtime/notify';
import { openMeeting, openMeetingAt, openTask, setView, type List } from '../../hub/view';
import { clock } from '../../hub/tasks/week/time';
import { MEMORY } from '../../hub/wiki/shared';
import { ago, command } from '../../ui/util';
import { forkChat } from '../../chat/chatActions';
import { specPrompt } from '../../../../shared/build/specTasks';
import { startModeFor } from '../../../../shared/workspace/providers';
import { paletteFeature } from '../../../../shared/workspace/featureUse';
import type { PaletteItem } from './paletteLogic';
import { newChat, rememberModel } from '../newChat';
import { isPortfolioShown, setPortfolioShown } from '../../finance/usePortfolioShown';
import { runEditorCommand } from '../../workspace/editor/commands';
import { runScmCommand } from '../../workspace/changes/scmCommands';
import { openKeybindings } from '../../workspace/editor/keys/keybindings';

const KIND_LABEL = { task: 'Task', meeting: 'Meeting', wiki: 'Library', claim: 'Claim', job: 'Routine' };

export function itemMeta(i: PaletteItem) {
  const when =
    i.at == null ? '' : new Date(i.at).toDateString() === new Date().toDateString() ? clock(i.at) : ago(i.at);
  return [i.said ? 'Transcript' : KIND_LABEL[i.kind], i.profile === 'work' ? 'Work' : 'Personal', i.state ?? when]
    .filter(Boolean)
    .join(' · ');
}

export function openItem(i: PaletteItem) {
  track('palette:open');
  if (i.kind === 'task') openTask(i);
  else if (i.said) openMeetingAt(i, i.said.query);
  else if (i.kind === 'meeting') openMeeting(i);
  else if (i.kind === 'job') setView({ list: 'jobs', open: `${i.profile}:${i.id}` });
  else if (i.kind === 'claim') setView({ list: 'wiki', open: i.fact?.page_id ?? MEMORY, anchor: i.id });
  else setView({ list: 'wiki', open: i.id, anchor: null });
  command('assistant');
}

export function perform(id: string) {
  const feature = paletteFeature(id);
  if (feature) track(feature);
  if (id.startsWith('editor:') || id.startsWith('git:')) {
    // After the palette has closed and handed focus back.
    requestAnimationFrame(() => runEditorCommand(id) || runScmCommand(id));
    return;
  }
  const [kind, ...rest] = id.split(':');
  const arg = rest.join(':');
  if (kind === 'codex') {
    const add = arg === 'newtask';
    setView({ list: add ? 'tasks' : (arg as List), open: null, person: null });
    command('assistant');
    if (add) requestAnimationFrame(() => requestAnimationFrame(() => window.dispatchEvent(new Event('tasks:add'))));
    return;
  }
  if (kind === 'pin') {
    const chat = getState().live.find((c) => c.sessionId === arg);
    send(chat ? { type: 'view', id: chat.id } : { type: 'open_session', sessionId: arg });
  } else if (kind === 'model') {
    rememberModel(getState().session.provider, arg);
    send({ type: 'set_model', model: arg });
  } else if (kind === 'effort') send({ type: 'set_effort', effort: arg });
  else if (kind === 'mode') send({ type: 'set_permission_mode', mode: arg });
  else if (id === 'newChat') newChat();
  else if (kind === 'newChat') {
    const p = appSettings.get().providers.find((o) => o.id === arg);
    if (p?.enabled) newChat({ provider: p.id });
    else notice(p?.note ?? 'That provider is not available');
  } else if (id === 'forkChat') forkChat();
  else if (id === 'compact') send({ type: 'prompt', text: '/compact' });
  else if (id === 'review') send({ type: 'set_review', on: !getState().session.review });
  else if (id === 'spec') {
    // biome-ignore lint/style/noNonNullAssertion: startModeFor returns a mode for any mode that is not null
    send({ type: 'set_permission_mode', mode: startModeFor('plan', getState().session.provider)! });
    window.dispatchEvent(new CustomEvent('agentview:insert', { detail: { text: specPrompt('') } }));
  } else if (id === 'stop') send({ type: 'interrupt' });
  else if (id === 'restart') send({ type: 'restart' });
  else if (id === 'file') setUi({ switcherOpen: true });
  else if (id === 'repo') setUi({ repoPicker: true });
  else if (id === 'notify') toggleNotify();
  else if (id === 'finance:portfolio') setPortfolioShown(!isPortfolioShown());
  else if (id === 'finance:personal') {
    setUi({ finance: { symbol: null, view: 'personal' } });
    command('page:finance');
  } else if (id === 'shortcuts') window.dispatchEvent(new Event('agentview:shortcuts'));
  else if (id === 'keybindings') openKeybindings();
  window.dispatchEvent(new CustomEvent('agentview:command', { detail: { id } }));
}
