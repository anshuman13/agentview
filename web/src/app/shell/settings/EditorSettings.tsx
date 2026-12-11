import { SegmentedControl, Switch } from '../../../ui';
import { CODE_FONT_SIZES, codeFontSize, setCodeFontSize } from '../../../ui/code/codeFont';
import {
  TAB_SIZES,
  formatOnSave,
  insertSpaces,
  minimap,
  type RenderWhitespace,
  renderWhitespace,
  stickyScroll,
  tabSize,
  wordWrap,
} from '../../../workspace/editor/settings';
import { GroupHead } from './GroupHead';
import { Setting } from './settingsSearch';

const SIZE_OPTIONS = CODE_FONT_SIZES.map((px) => ({ value: String(px), label: String(px) }));
const TAB_OPTIONS = TAB_SIZES.map((n) => ({ value: String(n), label: String(n) }));
const WHITESPACE_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'boundary', label: 'Boundary' },
];

type Toggle = typeof wordWrap;

function SwitchRow({ label, hint, value }: { label: string; hint?: string; value: Toggle }) {
  const on = value.use();
  return (
    <Setting label={label} hint={hint}>
      <Switch size="sm" aria-label={label} checked={on} onChange={() => value.save(!on)} />
    </Setting>
  );
}

// Settings > Editor: how the Editor tab shows and edits files, kept per browser.
export function EditorSettings({ onBack }: { onBack: () => void }) {
  const size = codeFontSize.use();
  const tab = tabSize.use();
  const whitespace = renderWhitespace.use();
  return (
    <section className="st-group" aria-label="Editor">
      <GroupHead title="Editor" onBack={onBack} />
      <Setting label="Code font size" hint="13 is the default">
        <SegmentedControl
          label="Code font size"
          options={SIZE_OPTIONS}
          value={String(size)}
          onChange={(px) => setCodeFontSize(Number(px))}
        />
      </Setting>
      <Setting label="Tab size" hint="For files with no indent">
        <SegmentedControl
          label="Tab size"
          options={TAB_OPTIONS}
          value={String(tab)}
          onChange={(n) => tabSize.save(Number(n))}
        />
      </Setting>
      <SwitchRow label="Insert spaces" hint="Tab inserts spaces in files without indent" value={insertSpaces} />
      <SwitchRow label="Word wrap" hint="Wrap long lines when a file opens" value={wordWrap} />
      <SwitchRow label="Format on save" hint="Run the project's formatter before saving" value={formatOnSave} />
      <SwitchRow label="Minimap" value={minimap} />
      <SwitchRow label="Sticky scroll" hint="Pin the headers of the scopes at the top" value={stickyScroll} />
      <Setting label="Render whitespace">
        <SegmentedControl
          label="Render whitespace"
          options={WHITESPACE_OPTIONS}
          value={whitespace}
          onChange={(v) => renderWhitespace.save(v as RenderWhitespace)}
        />
      </Setting>
    </section>
  );
}
