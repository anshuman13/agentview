import { useState } from 'react';
import { SegmentedControl, Switch, TextField } from '../../../ui';
import { CODE_FONT_SIZES, codeFontSize, setCodeFontSize } from '../../../ui/code/codeFont';
import {
  TAB_SIZES,
  type AutoSave,
  autoSave,
  bracketPairColors,
  unicodeHighlightSetting,
  linkedEditingSetting,
  addImportsOnSave,
  emmetSetting,
  enablePreview,
  fixAllOnSave,
  formatOnPaste,
  formatOnSave,
  formatOnType,
  inlayHintsSetting,
  type InlayHints,
  implementationsCodeLens,
  referencesCodeLens,
  insertFinalNewline,
  insertSpaces,
  minimap,
  organizeOnSave,
  updateImportsOnPaste,
  type RenderWhitespace,
  renderWhitespace,
  rulers,
  stickyScroll,
  tabSize,
  trimFinalNewlines,
  trimTrailingWhitespace,
  wordWrap,
  wordBasedSuggestions,
} from '../../../workspace/editor/settings';
import { GroupHead } from './GroupHead';
import { Setting } from './settingsSearch';

const SIZE_OPTIONS = CODE_FONT_SIZES.map((px) => ({ value: String(px), label: String(px) }));
const TAB_OPTIONS = TAB_SIZES.map((n) => ({ value: String(n), label: String(n) }));
const AUTO_SAVE_OPTIONS = [
  { value: 'off', label: 'Off' },
  { value: 'afterDelay', label: 'After delay' },
  { value: 'onFocusChange', label: 'On focus change' },
];
const INLAY_OPTIONS = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
  { value: 'hold', label: 'While holding ⌃⌥' },
];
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

function RulersRow() {
  const saved = rulers.use();
  const [draft, setDraft] = useState(saved);
  return (
    <Setting label="Rulers" hint="Columns to draw a line at, comma-separated">
      <TextField
        size="sm"
        className="st-name"
        aria-label="Rulers"
        placeholder="80, 120"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => rulers.save(draft.trim())}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </Setting>
  );
}

// Settings > Editor: how the Editor tab shows and edits files, kept per browser.
export function EditorSettings({ onBack }: { onBack: () => void }) {
  const size = codeFontSize.use();
  const tab = tabSize.use();
  const whitespace = renderWhitespace.use();
  const auto = autoSave.use();
  const inlay = inlayHintsSetting.use();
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
      <SwitchRow
        label="Enable preview"
        hint="A single click opens a tab that the next one replaces"
        value={enablePreview}
      />
      <Setting label="Auto Save" hint="After delay writes 1 second after the last edit">
        <SegmentedControl
          label="Auto Save"
          options={AUTO_SAVE_OPTIONS}
          value={auto}
          onChange={(v) => autoSave.save(v as AutoSave)}
        />
      </Setting>
      <SwitchRow label="Trim trailing whitespace" hint="On save, except in Markdown" value={trimTrailingWhitespace} />
      <SwitchRow label="Insert final newline" hint="End the file with a newline on save" value={insertFinalNewline} />
      <SwitchRow label="Trim final newlines" hint="Keep one newline at the end on save" value={trimFinalNewlines} />
      <SwitchRow
        label="Add missing imports on save"
        hint="TypeScript and JavaScript files (source.addMissingImports)"
        value={addImportsOnSave}
      />
      <SwitchRow label="Organize imports on save" hint="TypeScript and JavaScript files" value={organizeOnSave} />
      <SwitchRow
        label="Update imports on paste"
        hint="Add the imports code pasted from another TypeScript or JavaScript file needs"
        value={updateImportsOnPaste}
      />
      <SwitchRow
        label="Fix all on save"
        hint="Apply the project's Biome, ESLint or ruff safe fixes"
        value={fixAllOnSave}
      />
      <SwitchRow label="Format on save" hint="Run the project's formatter after the fixes" value={formatOnSave} />
      <RulersRow />
      <SwitchRow
        label="Bracket pair colorization"
        hint="Colour (), [] and {} by nesting depth"
        value={bracketPairColors}
      />
      <SwitchRow
        label="Highlight Unicode"
        hint="Box invisible characters and letters that look like ASCII, with a hover to replace them"
        value={unicodeHighlightSetting}
      />
      <SwitchRow
        label="Linked editing"
        hint="Renaming an opening tag renames its closing tag, in HTML and JSX"
        value={linkedEditingSetting}
      />
      <SwitchRow
        label="Emmet"
        hint="Tab expands abbreviations like div.row>span*3 in HTML, JSX and CSS"
        value={emmetSetting}
      />
      <SwitchRow
        label="Format on paste"
        hint="Format the pasted lines with the project's formatter"
        value={formatOnPaste}
      />
      <SwitchRow label="Format on type" hint="Re-indent the line after typing }, ; or Enter" value={formatOnType} />
      <SwitchRow
        label="Word based suggestions"
        hint="Suggest words from the open files where no language server completes"
        value={wordBasedSuggestions}
      />
      <Setting label="Inlay hints" hint="Parameter names and inferred types in TypeScript and JavaScript">
        <SegmentedControl
          label="Inlay hints"
          options={INLAY_OPTIONS}
          value={inlay}
          onChange={(v) => inlayHintsSetting.save(v as InlayHints)}
        />
      </Setting>
      <SwitchRow
        label="References CodeLens"
        hint="Show how often functions, classes, methods and exported constants are referenced, in TypeScript"
        value={referencesCodeLens}
      />
      <SwitchRow
        label="Implementations CodeLens"
        hint="Show how many classes implement an interface or abstract member, in TypeScript"
        value={implementationsCodeLens}
      />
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
