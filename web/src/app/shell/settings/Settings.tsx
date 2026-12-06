import { useEffect, useState } from 'react';
import {
  Confirm,
  type ConfirmRequest,
  Dialog,
  Button,
  IconButton,
  FormRow,
  SectionHeader,
  SegmentedControl,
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
import { ModelsSettings } from './ModelsSettings';
import { VIEWS } from '../ActivityBar';
import { TRANSCRIPT_VIEWS } from '../../../chat/transcript/rows/steps';
import { setTranscriptView, transcriptView } from '../../../chat/transcript/transcriptView';
import { setTranscriptWidth, TRANSCRIPT_WIDTHS, transcriptWidth } from '../../../chat/transcript/transcriptWidth';
import { CODE_FONT_SIZES, codeFontSize, setCodeFontSize } from '../../../ui/code/codeFont';
import { canHideView, hiddenViews, toggleHiddenView } from './hiddenViews';
import { command } from '../../../ui/util';

const webSha = typeof __APP_SHA__ === 'string' ? __APP_SHA__ : '';

const versionText = (sha = webSha) => sha || 'Unknown';

const tauriAppVersion = async () => {
  const invoke = tauriInvoke();
  return invoke ? String(await invoke('plugin:app|version')) : '';
};

export function PrivacyGroup({
  on,
  anyHidden,
  onToggle,
  onOpen,
  onInfo,
}: {
  on: boolean;
  anyHidden: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onInfo: () => void;
}) {
  return (
    <section className="st-group">
      <SectionHeader
        label="Privacy"
        actions={<IconButton icon="info" label="About feature analytics" onClick={onInfo} />}
      />
      <FormRow label="Feature analytics">
        <Switch size="sm" aria-label="Feature analytics" checked={on} onChange={onToggle} />
      </FormRow>
      {(on || anyHidden) && (
        <FormRow label="Feature use">
          <Button small onClick={onOpen}>
            Show
          </Button>
        </FormRow>
      )}
    </section>
  );
}

function PrivacySettings() {
  const on = appSettings.use((s) => s.featureUse);
  const anyHidden = appSettings.use((s) => s.hiddenFeatures.length > 0);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const [sheet, setSheet] = useState<'use' | 'info' | null>(null);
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
      <PrivacyGroup
        on={on}
        anyHidden={anyHidden}
        onToggle={toggle}
        onOpen={() => setSheet('use')}
        onInfo={() => setSheet('info')}
      />
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
      {sheet === 'use' && <FeatureUseSheet onClose={() => setSheet(null)} />}
      {sheet === 'info' && (
        <Dialog
          size="sm"
          title="Feature analytics"
          detail="Counts per feature per day, kept on this Mac for 90 days, never sent anywhere."
          onClose={() => setSheet(null)}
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
    <FormRow label="Mac name" hint="Shown instead of the hostname">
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
    </FormRow>
  );
}

function ActivityBarSettings() {
  const hidden = hiddenViews.use();
  return (
    <section className="st-group">
      <SectionHeader label="Activity bar" />
      {VIEWS.filter((v) => canHideView(v.id)).map((v) => (
        <FormRow key={v.id} label={v.title}>
          <Switch
            size="sm"
            aria-label={`Show ${v.title}`}
            checked={!hidden.includes(v.id)}
            onChange={() => toggleHiddenView(v.id)}
          />
        </FormRow>
      ))}
    </section>
  );
}

const VIEW_OPTIONS = TRANSCRIPT_VIEWS.map((v) => ({
  value: v,
  label: { normal: 'Normal', thinking: 'Thinking', verbose: 'Verbose' }[v],
}));
const WIDTH_OPTIONS = TRANSCRIPT_WIDTHS.map((w) => ({ value: w, label: w === 'wide' ? 'Wide' : 'Narrow' }));
const SIZE_OPTIONS = CODE_FONT_SIZES.map((px) => ({ value: String(px), label: String(px) }));
const THEME_OPTIONS = (Object.keys(THEME_NAMES) as Theme[]).map((t) => ({ value: t, label: THEME_NAMES[t] }));

function AppearanceSettings() {
  const [theme, toggleTheme] = useTheme();
  const view = transcriptView.use();
  const width = transcriptWidth.use();
  const size = codeFontSize.use();
  return (
    <section className="st-group">
      <SectionHeader label="Appearance" />
      <FormRow label="Theme">
        <SegmentedControl
          label="Theme"
          options={THEME_OPTIONS}
          value={theme}
          onChange={(t) => t !== theme && toggleTheme()}
        />
      </FormRow>
      <FormRow label="Transcript view">
        <SegmentedControl label="Transcript view" options={VIEW_OPTIONS} value={view} onChange={setTranscriptView} />
      </FormRow>
      <FormRow label="Transcript width">
        <SegmentedControl
          label="Transcript width"
          options={WIDTH_OPTIONS}
          value={width}
          onChange={setTranscriptWidth}
        />
      </FormRow>
      <FormRow label="Code font size" hint="13 is the default">
        <SegmentedControl
          label="Code font size"
          options={SIZE_OPTIONS}
          value={String(size)}
          onChange={(px) => setCodeFontSize(Number(px))}
        />
      </FormRow>
    </section>
  );
}

export function SettingsView({ showDesign, phoneVersion }: { showDesign?: boolean; phoneVersion?: string }) {
  return (
    <div className="st-page">
      <section className="st-group">
        <SectionHeader label="About" />
        <FormRow label="App version" value={versionText()} />
        <MacNameRow />
        {phoneVersion && <FormRow label="Desktop app" value={phoneVersion} />}
        {showDesign && (
          <FormRow label="Design" hint="Primitives and states">
            <Button small onClick={() => location.assign('/design')}>
              Open
            </Button>
          </FormRow>
        )}
      </section>
      <AppearanceSettings />
      <ActivityBarSettings />
      <section className="st-group">
        <SectionHeader label="Tools" />
        <FormRow label="MCP servers">
          <Button small onClick={() => command('page:mcp')}>
            Open
          </Button>
        </FormRow>
      </section>
      <ModelsSettings />
      <PrivacySettings />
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
