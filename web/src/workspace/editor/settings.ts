import { createStore } from '../../ui/hooks/createStore';
import { save, stored } from '../../ui/util';

export const TAB_SIZES = [2, 4, 8] as const;
export type RenderWhitespace = 'none' | 'boundary';

// One editor setting kept per browser: its store and a setter that saves it.
function setting<T>(key: string, fallback: T) {
  const store = createStore<T>(stored<T>(`agentview.${key}`, fallback));
  const set = (value: T) => {
    save(`agentview.${key}`, value);
    store.set(value);
  };
  return Object.assign(store, { save: set });
}

export const tabSize = setting<number>('tabSize', 2);
export const insertSpaces = setting<boolean>('insertSpaces', true);
export const wordWrap = setting<boolean>('wordWrap', false);
export const formatOnSave = setting<boolean>('formatOnSave', false);
export const formatOnPaste = setting<boolean>('formatOnPaste', false);
export const formatOnType = setting<boolean>('formatOnType', false);
export const minimap = setting<boolean>('minimap', false);
export const stickyScroll = setting<boolean>('stickyScroll', true);
export const renderWhitespace = setting<RenderWhitespace>('renderWhitespace', 'none');
export type AutoSave = 'off' | 'afterDelay' | 'onFocusChange';
export const autoSave = setting<AutoSave>('autoSave', 'off');
export const organizeOnSave = setting<boolean>('organizeOnSave', false);
export const addImportsOnSave = setting<boolean>('addImportsOnSave', false);
export const updateImportsOnPaste = setting<boolean>('updateImportsOnPaste', true);
export const fixAllOnSave = setting<boolean>('fixAllOnSave', false);
export const enablePreview = setting<boolean>('enablePreview', true);
export const trimTrailingWhitespace = setting<boolean>('trimTrailingWhitespace', false);
export const insertFinalNewline = setting<boolean>('insertFinalNewline', false);
export const trimFinalNewlines = setting<boolean>('trimFinalNewlines', false);
export const rulers = setting<string>('rulers', '');
export const bracketPairColors = setting<boolean>('bracketPairColors', true);
export const unicodeHighlightSetting = setting<boolean>('unicodeHighlight', true);
export const linkedEditingSetting = setting<boolean>('linkedEditing', true);
export const emmetSetting = setting<boolean>('emmet', true);
export const wordBasedSuggestions = setting<boolean>('wordBasedSuggestions', true);
export type InlayHints = 'on' | 'off' | 'hold';
export const inlayHintsSetting = setting<InlayHints>('inlayHints', 'on');
export const referencesCodeLens = setting<boolean>('referencesCodeLens', false);
export const implementationsCodeLens = setting<boolean>('implementationsCodeLens', false);
