import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Confirm,
  type ConfirmRequest,
  Dialog,
  Button,
  IconButton,
  SegmentedControl,
  SettingsRow,
  Switch,
  TextField,
} from '../../../ui';
import { tauriInvoke } from '../../runtime/tauri';
import { appSettings } from '../../appSettings';
import { saveMacLabel } from '../../settingsApi';
import { loadMacName, useMacName } from '../statusbar/macName';
import { saveFeatureUse } from '../../featureUseApi';
import { notice } from '../../store';
import { hubDebug } from '../../runtime/hubDebug';
import { THEME_NAMES, useTheme, type Theme } from '../../theme';
import { FeatureUseSheet } from './FeatureUseSheet';
import { GroupHead } from './GroupHead';
import { Setting, SettingsSearch } from './settingsSearch';
import { ModelsSettings } from './ModelsSettings';
import { EditorSettings } from './EditorSettings';
import { KeybindingsGroup } from '../../../workspace/editor/keys/KeybindingsGroup';
import { clearKeybindingsOpen, keybindingsPending } from '../../../workspace/editor/keys/keybindings';
import { VIEWS } from '../ActivityBar';
import { TRANSCRIPT_VIEWS } from '../../../chat/transcript/rows/steps';
import { setTranscriptView, transcriptView } from '../../../chat/transcript/transcriptView';
import { setTranscriptWidth, TRANSCRIPT_WIDTHS, transcriptWidth } from '../../../chat/transcript/transcriptWidth';
import { canHideView, hiddenViews, toggleHiddenView } from './hiddenViews';
import { command, cx } from '../../../ui/util';

const webSha = typeof __APP_SHA__ === 'string' ? __APP_SHA__ : '';

const versionText = (sha = webSha) => sha || 'Unknown';

const tauriAppVersion = async () => {
  const invoke = tauriInvoke();
  return invoke ? String(await invoke('plugin:app|version')) : '';
};

const GROUPS = [
  'Appearance',
  'Editor',
  'Keyboard Shortcuts',
  'Models',
  'Activity bar',
  'Privacy',
  'Tools',
  'About',
] as const;
type Group = (typeof GROUPS)[number];
type Back = { onBack: () => void };

export function PrivacyGroup({
  on,
  onToggle,
  onInfo,
  onBack,
}: Back & { on: boolean; onToggle: () => void; onInfo: () => void }) {
  return (
    <section className="st-group" aria-label="Privacy">
      <GroupHead
        title="Privacy"
        onBack={onBack}
        actions={<IconButton icon="info" label="About feature analytics" onClick={onInfo} />}
      />
      <Setting label="Feature analytics" hint="Counts stay on this Mac">
        <Switch size="sm" aria-label="Feature analytics" checked={on} onChange={onToggle} />
      </Setting>
    </section>
  );
}

function PrivacySettings({ onBack }: Back) {
  const on = appSettings.use((s) => s.featureUse);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const [info, setInfo] = useState(false);
  const save = (featureUse: boolean) =>
    saveFeatureUse(featureUse).then(
      (r) => appSettings.patch({ featureUse: r.featureUse ?? false }),
      (err) => notice(err instanceof Error ? err.message : 'Could not save'),
    );
  const toggle = () =>
    on
      ? setAsk({
          title: 'Turn off feature analytics?',
          detail: 'The counts so far are deleted.',
          action: 'Turn off',
          run: () => save(false),
        })
      : void save(true);
  return (
    <>
      <PrivacyGroup on={on} onToggle={toggle} onInfo={() => setInfo(true)} onBack={onBack} />
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
      {info && (
        <Dialog
          size="sm"
          title="Feature analytics"
          detail="Counts per feature per day, kept on this Mac for 90 days, never sent anywhere."
          onClose={() => setInfo(false)}
          actions={(done) => <Button onClick={done}>Close</Button>}
        />
      )}
    </>
  );
}

// The label this Mac shows in the status bar and in every Macs list, saved on blur or Enter.
function MacNameRow() {
  const saved = appSettings.use((s) => s.macLabel);
  const name = useMacName();
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);
  const save = () => {
    const label = draft.trim();
    if (label === saved) return setDraft(saved);
    saveMacLabel(label).then(
      (s) => {
        appSettings.patch({ macLabel: s.macLabel ?? '' });
        loadMacName();
      },
      (err) => {
        setDraft(saved);
        notice(err instanceof Error ? err.message : 'Could not save');
      },
    );
  };
  return (
    <Setting label="Mac name" hint="Shown instead of the hostname">
      <TextField
        size="sm"
        className="st-name"
        aria-label="Mac name"
        maxLength={64}
        placeholder={name || 'Hostname'}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </Setting>
  );
}

function ActivityBarSettings({ onBack }: Back) {
  const hidden = hiddenViews.use();
  return (
    <section className="st-group" aria-label="Activity bar">
      <GroupHead title="Activity bar" onBack={onBack} />
      {VIEWS.filter((v) => canHideView(v.id)).map((v) => (
        <Setting key={v.id} label={v.title}>
          <Switch
            size="sm"
            aria-label={`Show ${v.title}`}
            checked={!hidden.includes(v.id)}
            onChange={() => toggleHiddenView(v.id)}
          />
        </Setting>
      ))}
    </section>
  );
}

const VIEW_OPTIONS = TRANSCRIPT_VIEWS.map((v) => ({
  value: v,
  label: { normal: 'Normal', thinking: 'Thinking', verbose: 'Verbose' }[v],
}));
const WIDTH_OPTIONS = TRANSCRIPT_WIDTHS.map((w) => ({ value: w, label: w === 'wide' ? 'Wide' : 'Narrow' }));
const THEME_OPTIONS = (Object.keys(THEME_NAMES) as Theme[]).map((t) => ({ value: t, label: THEME_NAMES[t] }));

function AppearanceSettings({ onBack }: Back) {
  const [theme, toggleTheme] = useTheme();
  const view = transcriptView.use();
  const width = transcriptWidth.use();
  return (
    <section className="st-group" aria-label="Appearance">
      <GroupHead title="Appearance" onBack={onBack} />
      <Setting label="Theme">
        <SegmentedControl
          label="Theme"
          options={THEME_OPTIONS}
          value={theme}
          onChange={(t) => t !== theme && toggleTheme()}
        />
      </Setting>
      <Setting label="Transcript view">
        <SegmentedControl label="Transcript view" options={VIEW_OPTIONS} value={view} onChange={setTranscriptView} />
      </Setting>
      <Setting label="Transcript width">
        <SegmentedControl
          label="Transcript width"
          options={WIDTH_OPTIONS}
          value={width}
          onChange={setTranscriptWidth}
        />
      </Setting>
    </section>
  );
}

function ToolsSettings({ onBack }: Back) {
  return (
    <section className="st-group" aria-label="Tools">
      <GroupHead title="Tools" onBack={onBack} />
      <Setting label="MCP servers" onClick={() => command('page:mcp')} />
    </section>
  );
}

// Things set once or only read: versions, the Mac's name, the design gallery and the feature use counts.
export function AboutGroup({
  showDesign,
  phoneVersion,
  featureUse,
  onFeatureUse,
  onBack,
}: Back & { showDesign?: boolean; phoneVersion?: string; featureUse: boolean; onFeatureUse: () => void }) {
  return (
    <section className="st-group" aria-label="About">
      <GroupHead title="About" onBack={onBack} />
      <Setting label="App version" value={versionText()} />
      {phoneVersion && <Setting label="Desktop app" value={phoneVersion} />}
      <MacNameRow />
      {featureUse && <Setting label="Feature use" onClick={onFeatureUse} />}
      {showDesign && <Setting label="Design" hint="Primitives and states" onClick={() => location.assign('/design')} />}
    </section>
  );
}

function AboutSettings(props: Back & { showDesign?: boolean; phoneVersion?: string }) {
  const featureUse = appSettings.use((s) => s.featureUse || s.hiddenFeatures.length > 0);
  const [sheet, setSheet] = useState(false);
  return (
    <>
      <AboutGroup {...props} featureUse={featureUse} onFeatureUse={() => setSheet(true)} />
      {sheet && <FeatureUseSheet onClose={() => setSheet(false)} />}
    </>
  );
}

type PageProps = Back & { showDesign?: boolean; phoneVersion?: string };
const PAGES: Record<Group, (p: PageProps) => ReactNode> = {
  Appearance: AppearanceSettings,
  Editor: EditorSettings,
  'Keyboard Shortcuts': KeybindingsGroup,
  Models: ModelsSettings,
  'Activity bar': ActivityBarSettings,
  Privacy: PrivacySettings,
  Tools: ToolsSettings,
  About: AboutSettings,
};

// Settings: the search field, then the groups as a plain list on the left and the picked group's rows on the right
// (the first group until one is picked). Under 520px the list and a group take turns, with Back. Typing filters the
// rows of every group, each under its group's name.
export function SettingsView({ showDesign, phoneVersion }: { showDesign?: boolean; phoneVersion?: string }) {
  const [group, setGroup] = useState<Group | null>(() => (keybindingsPending() ? 'Keyboard Shortcuts' : null));
  const [query, setQuery] = useState('');
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focus = () => field.current?.focus();
    clearKeybindingsOpen();
    const keys = () => {
      clearKeybindingsOpen();
      setQuery('');
      setGroup('Keyboard Shortcuts');
    };
    window.addEventListener('settings:search', focus);
    window.addEventListener('settings:keybindings', keys);
    return () => {
      window.removeEventListener('settings:search', focus);
      window.removeEventListener('settings:keybindings', keys);
    };
  }, []);
  const onBack = () => setGroup(null);
  const shown = group ?? GROUPS[0];
  const page = (g: Group) => {
    const Page = PAGES[g];
    return <Page onBack={onBack} showDesign={showDesign} phoneVersion={phoneVersion} />;
  };
  const q = query.trim();
  return (
    <div className={cx('st-page', group !== null && 'st-picked')}>
      <TextField
        ref={field}
        size="sm"
        className="st-search"
        aria-label="Search settings"
        placeholder="Search settings"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
      />
      {q ? (
        <div className="st-hits">
          {GROUPS.map((g) => (
            <SettingsSearch key={g} value={{ query: q, group: g }}>
              {page(g)}
            </SettingsSearch>
          ))}
          <p className="st-none">No setting matches</p>
        </div>
      ) : (
        <div className="st-panes">
          <section className="st-group st-list" aria-label="Settings groups">
            {GROUPS.map((g) => (
              <SettingsRow key={g} className={cx(g === shown && 'st-on')} label={g} onClick={() => setGroup(g)} />
            ))}
          </section>
          <div className="st-pane">{page(shown)}</div>
        </div>
      )}
    </div>
  );
}

export function Settings({
  dev = import.meta.env.DEV,
  debug = hubDebug,
  appVersion = tauriAppVersion,
}: {
  dev?: boolean;
  debug?: () => Promise<boolean>;
  appVersion?: () => Promise<string>;
}) {
  const [flag, setFlag] = useState<boolean>();
  const [tauriVersion, setTauriVersion] = useState<string>();
  useEffect(() => {
    if (!dev) debug().then(setFlag, () => setFlag(false));
  }, [dev, debug]);
  useEffect(() => {
    appVersion().then(setTauriVersion, () => {});
  }, [appVersion]);
  return <SettingsView showDesign={dev || flag} phoneVersion={tauriVersion} />;
}
