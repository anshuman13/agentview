import { useState } from 'react';
import { Pressable, QuickPick, Spinner, Tooltip } from '../../../ui';
import { Icon } from '../../../ui/Icon';
import {
  editorStatus,
  LANGUAGE_MODES,
  languageLoading,
  languageModes,
  languagePick,
  projectCounts,
  tsProblems,
  type EditorStatus,
} from '../../../workspace/editor/commands';
import { changeEol, eolPick, pickEol } from '../../../workspace/editor/save/eol';
import { encodingPick, reopenWithEncoding, saveWithEncoding } from '../../../workspace/editor/save/encoding';
import { ENCODINGS, isEncoding } from '../../../../../shared/protocol';

export function EditorItems() {
  const status = editorStatus.use();
  const problems = tsProblems.use();
  const project = projectCounts.use();
  const [pick, setPick] = useState<'indent' | 'spaces' | 'tabs' | null>(null);
  const picking = languagePick.use();
  const pickingEol = eolPick.use();
  const pickingEncoding = encodingPick.use();
  if (!status) return null;
  const { line, col, selected, selections, indent, eol, encoding, language } = status;
  const sel =
    selections > 1 ? ` (${selections} selections, ${selected} selected)` : selected ? ` (${selected} selected)` : '';
  const goTo = () => void import('../../../workspace/editor/find/find').then((m) => m.openGoToLine(status.view));
  const shown = project ?? (problems?.view === status.view ? problems : null);
  const showProblems = () =>
    void import('../../../workspace/editor/problems/problemStore').then((m) => m.openProblems());
  return (
    <>
      {shown && (
        <span data-drop="-5">
          <Tooltip text="Show Problems" describe={false}>
            <Pressable
              className="item"
              aria-label={`${shown.errors} errors, ${shown.warnings} warnings. Show Problems`}
              onClick={showProblems}
            >
              <Icon name="error" small /> {shown.errors} <Icon name="warning" small /> {shown.warnings}
            </Pressable>
          </Tooltip>
        </span>
      )}
      <span data-drop="0">
        <Tooltip text="Go to Line/Column" describe={false}>
          <Pressable className="item" aria-label={`Ln ${line}, Col ${col}${sel}. Go to Line`} onClick={goTo}>
            Ln {line}, Col {col}
            {sel}
          </Pressable>
        </Tooltip>
      </span>
      <span data-drop="-1">
        <Tooltip text={`Select Indentation (${status.indentFrom})`} describe={false}>
          <Pressable className="item" onClick={() => setPick('indent')}>
            {indent.spaces ? 'Spaces' : 'Tab Size'}: {indent.size}
          </Pressable>
        </Tooltip>
      </span>
      <span data-drop="-4">
        <Tooltip text={`Select Encoding (${status.encodingFrom})`} describe={false}>
          <Pressable className="item" onClick={() => encodingPick.set('menu')}>
            {ENCODINGS[encoding]}
          </Pressable>
        </Tooltip>
      </span>
      <span data-drop="-3">
        <Tooltip text="Select End of Line Sequence" describe={false}>
          <Pressable className="item" onClick={() => changeEol(status.view)}>
            {eol}
          </Pressable>
        </Tooltip>
      </span>
      <LanguageItem path={status.path} language={language} />
      {pick && <IndentPick status={status} step={pick} setStep={setPick} />}
      {picking && <LanguagePick status={status} />}
      {pickingEol && <EolPick status={status} />}
      {pickingEncoding && <EncodingPick status={status} step={pickingEncoding} />}
    </>
  );
}

function LanguageItem({ path, language }: { path: string; language: string }) {
  const loading = languageLoading.use();
  const py = /\.pyi?$/.test(path);
  const initializing = /\.[cm]?[jt]sx?$/.test(path) ? loading.ts : py && loading.py;
  const label = `Initializing ${py ? 'Python' : 'JS/TS'} language features`;
  return (
    <span data-drop="-2">
      <Tooltip text={initializing ? `${label}. Select Language Mode` : 'Select Language Mode'} describe={false}>
        <Pressable className="item" onClick={() => languagePick.set(true)}>
          {initializing && <Spinner size="sm" label={label} />}
          {language}
        </Pressable>
      </Tooltip>
    </span>
  );
}

type Step = 'indent' | 'spaces' | 'tabs';

function IndentPick({
  status,
  step,
  setStep,
}: {
  status: EditorStatus;
  step: Step;
  setStep: (s: Step | null) => void;
}) {
  const { view, path, indent } = status;
  const close = () => {
    setStep(null);
    view.focus();
  };
  const run = (f: (m: typeof import('../../../workspace/editor/statusInfo')) => void) => {
    void import('../../../workspace/editor/statusInfo').then(f);
    close();
  };
  if (step !== 'indent') {
    return (
      <QuickPick
        title="Select Tab Size for the Current File"
        current={String(indent.size)}
        items={[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ value: String(n), label: String(n) }))}
        onPick={(v) => run((m) => m.setIndent(view, path, { spaces: step === 'spaces', size: Number(v) }))}
        onClose={close}
      />
    );
  }
  const editable = !view.state.readOnly;
  return (
    <QuickPick
      title="Select Action"
      items={[
        { value: 'spaces', label: 'Indent Using Spaces' },
        { value: 'tabs', label: 'Indent Using Tabs' },
        { value: 'detect', label: 'Detect Indentation from Content' },
        ...(editable
          ? [
              { value: 'to-spaces', label: 'Convert Indentation to Spaces' },
              { value: 'to-tabs', label: 'Convert Indentation to Tabs' },
            ]
          : []),
      ]}
      onPick={(v) => {
        if (v === 'spaces' || v === 'tabs') setStep(v);
        else if (v === 'detect') run((m) => m.setIndent(view, path, m.detectIndent(view.state.doc.toString())));
        else run((m) => m.setIndent(view, path, { spaces: v === 'to-spaces', size: indent.size }, true));
      }}
      onClose={close}
    />
  );
}

function LanguagePick({ status }: { status: EditorStatus }) {
  const close = () => {
    languagePick.set(false);
    status.view.focus();
  };
  return (
    <QuickPick
      title="Select Language Mode"
      current={LANGUAGE_MODES.find((m) => m.label === status.language)?.value}
      items={LANGUAGE_MODES}
      onPick={(v) => {
        languageModes.set(new Map(languageModes.get()).set(status.path, v));
        close();
      }}
      onClose={close}
    />
  );
}

function EolPick({ status }: { status: EditorStatus }) {
  const close = () => {
    eolPick.set(false);
    status.view.focus();
  };
  return (
    <QuickPick
      title="Select End of Line Sequence"
      current={status.eol}
      items={[
        { value: 'LF', label: 'LF' },
        { value: 'CRLF', label: 'CRLF' },
      ]}
      onPick={(v) => {
        pickEol(status.path, v === 'CRLF' ? 'CRLF' : 'LF');
        close();
      }}
      onClose={close}
    />
  );
}

const ENCODING_ITEMS = (['utf8', 'utf8bom', 'utf16le', 'windows1252', 'iso88591'] as const).map((value) => ({
  value,
  label: ENCODINGS[value],
}));

function EncodingPick({ status, step }: { status: EditorStatus; step: 'menu' | 'reopen' | 'save' }) {
  const close = () => {
    encodingPick.set(null);
    status.view.focus();
  };
  if (step === 'menu') {
    const actions = [{ value: 'reopen', label: 'Reopen with Encoding' }];
    if (!status.view.state.readOnly) actions.push({ value: 'save', label: 'Save with Encoding' });
    return (
      <QuickPick
        key="menu"
        title="Select Action"
        items={actions}
        onPick={(v) => encodingPick.set(v === 'save' ? 'save' : 'reopen')}
        onClose={close}
      />
    );
  }
  return (
    <QuickPick
      key={step}
      title={step === 'save' ? 'Select File Encoding to Save with' : 'Select File Encoding to Reopen File'}
      current={status.encoding}
      items={ENCODING_ITEMS}
      onPick={(v) => {
        if (isEncoding(v)) (step === 'save' ? saveWithEncoding : reopenWithEncoding)(status.path, v);
        close();
      }}
      onClose={close}
    />
  );
}
