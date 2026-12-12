import { useEffect, useMemo, useRef, useState, type MouseEvent, type MutableRefObject, type PointerEvent } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, tooltips } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from '@codemirror/commands';
import { syntaxHighlighting } from '@codemirror/language';
import { MergeView, unifiedMergeView } from '@codemirror/merge';
import { classHighlighter } from '@lezer/highlight';
import { showChat } from '../ui/util';
import { isDark, useThemeName } from '../app/theme';
import { cssVars, Button, Menu, MenuItem } from '../ui';
import { linesQuote } from '../../../shared/text/linesQuote';
import { languageFor } from '../ui/code/codeHighlight';
import { blockAt, blockAtOld, revertBlock } from './changes/revertBlock';
import { stageChange, unstageChange } from './changes/stageChange';
import { lineComments } from './changes/lineComment';
import { deletedLineGutter } from './changes/deletedLines';
import { changeGutter } from './changes/changeGutter';
import { diffNavKeys } from './changes/diffNav';
import { reloadIndexRev } from './graph/RevisionFile';
import { conflictMarkers } from './changes/conflictMarkers';
import { useGit } from './changes/gitStatus';
import { EDITOR_COMMANDS, findKeyBindings, rebindKeys, vscodeEditing } from './editor/keymap';
import { keyOverrides } from './editor/keys/keybindings';
import { findWidget } from './editor/find/FindWidget';
import { GoToLine } from './editor/nav/GoToLine';
import { clearActiveEditor, languageModes, languageName, setActiveEditor } from './editor/commands';
import { formatEdits, formatTarget } from './editor/save/format';
import { formatOnInput, joinPasteFormat } from './editor/save/formatOnInput';
import { statusInfo } from './editor/statusInfo';
import { indentConfig, loadProjectConfig } from './editor/config/projectConfig';
import {
  bracketPairColors,
  unicodeHighlightSetting,
  linkedEditingSetting,
  emmetSetting,
  insertSpaces,
  minimap,
  renderWhitespace,
  rulers as rulerSetting,
  stickyScroll,
  tabSize,
  wordBasedSuggestions,
  inlayHintsSetting,
  referencesCodeLens,
  implementationsCodeLens,
} from './editor/settings';
import { wordCompletions } from './editor/wordCompletions';
import { snippetCompletions } from './editor/snippets/snippets';
import { SnippetPick } from './editor/snippets/SnippetPick';
import { FormatterPick } from './editor/save/FormatterPick';
import { emmet } from './editor/emmet/emmet';
import { EmmetWrap } from './editor/emmet/EmmetWrap';
import { RestorePick } from './editor/history/TimelineSection';
import { bracketColors } from './editor/decor/bracketColors';
import { unicodeHighlight } from './editor/decor/unicode';
import { linkedEditing } from './editor/linkedEditing';
import { links } from './editor/decor/links';
import { colorSwatches, hasColors } from './editor/decor/colors';
import { isLargeFile } from './editor/largeFile';
import { parseRulers, rulers } from './editor/decor/rulers';
import { minimapView } from './editor/decor/minimap';
import { stickyScrollView } from './editor/nav/stickyScroll';
import { boundaryWhitespace } from './editor/decor/whitespace';
import {
  PY_COMMANDS,
  TS_COMMANDS,
  isPyFile,
  isTsFile,
  tsFeatures,
  tsInlayHints,
  tsCodeLens,
  tsLinkedRanges,
  tsSemanticTokens,
} from './editor/ts/tsClient';
import { CallHierarchy } from './editor/ts/CallHierarchy';
import { References } from './editor/ts/References';
import { Problems } from './editor/problems/Problems';
import { fileLinter } from './editor/problems/fileLinter';
import { markdownAuthoring } from './editor/markdown/markdownAuthoring';
import { cssVarFeatures } from './editor/css/cssVars';
import { jsonSchemaFeatures } from './editor/json/jsonSchema';
import { QuickFix } from './editor/ts/QuickFix';
import { Rename } from './editor/ts/Rename';
import { sharedDoc } from './editor/sharedDoc';
import { navTracker, placeCaret, takePendingCaret, trackView } from './editor/nav/navHistory';
import { blame } from './blame/blameExtension';

export type FileData = {
  path: string;
  content: string;
  original: string;
  image?: boolean;
  // A changed image at a revision: the URL of each side, null where the file is missing.
  sides?: { before: string | null; after: string | null };
  binary?: boolean;
  error?: string;
};

type EditorProps = {
  file: FileData;
  diff: boolean;
  // A file shown as it was in a commit: no edits, references or rename.
  readOnly?: boolean;
  // The read-only HEAD against index diff of a staged file: its gutter peek and line menu offer Unstage.
  staged?: boolean;
  // The commit a read-only file view or revision diff is shown at: its blame is that commit's, on the new side.
  blameRev?: string;
  split?: boolean;
  wrap: boolean;
  changesOnly: boolean;
  line?: number | null;
  viewRef: MutableRefObject<EditorView | null>;
  // The focused group's editor: its view is the one the palette commands run on.
  active?: boolean;
  chat?: string;
  // The buffer key: editable views with the same key show one text.
  shareKey?: string;
  unsaved?: string;
  onChange?: (text: string) => void;
  onSave?: (text: string) => void;
};

const publish = (view: EditorView, path: string) => {
  setActiveEditor(
    view,
    isTsFile(path)
      ? [...EDITOR_COMMANDS, ...TS_COMMANDS]
      : isPyFile(path)
        ? [...EDITOR_COMMANDS, ...PY_COMMANDS]
        : EDITOR_COMMANDS,
  );
  trackView(view, path);
};
const PRESS_MS = 500;
// The merge default (scanLimit 500) marks a whole long file changed; a full diff of 5000 lines takes about 50ms.
const diffConfig = { timeout: 500 };

function toComposer(text: string) {
  showChat();
  window.dispatchEvent(new CustomEvent('agentview:insert', { detail: { text } }));
  window.dispatchEvent(new CustomEvent('agentview:focus'));
}

// Puts the line into the composer as `path:line`: code, so a reply can point at it.
const quoteLine = (path: string, line: number, text: string) => toComposer(`\`${path}:${line}\`: ${text.trim()}`);

type Pick = { x: number; y: number; text: string };

// The whole lines a selection in the file covers, as the composer quote; null when nothing is selected.
function pickOf(view: EditorView, path: string): Pick | null {
  const { from, to, head } = view.state.selection.main;
  if (from === to) return null;
  const doc = view.state.doc;
  const first = doc.lineAt(from);
  let last = doc.lineAt(to);
  if (to === last.from && last.number > first.number) last = doc.line(last.number - 1);
  const at = view.coordsAtPos(head);
  if (!at) return null;
  return {
    x: at.left,
    y: at.bottom + 4,
    text: linesQuote(path, first.number, last.number, doc.sliceString(first.from, last.to)),
  };
}

export function Editor({
  file,
  diff,
  readOnly = false,
  staged = false,
  blameRev,
  split = false,
  wrap,
  changesOnly,
  line,
  viewRef,
  active = true,
  chat,
  shareKey,
  unsaved,
  onChange,
  onSave,
}: EditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const isActive = useRef(active);
  isActive.current = active;
  const scroll = useRef<{ path: string; top: number; head: number } | null>(null);
  const save = useRef(onSave);
  save.current = onSave;
  const change = useRef(onChange);
  change.current = onChange;
  const tab = tabSize.use();
  const spaces = insertSpaces.use();
  const whitespace = renderWhitespace.use();
  const sticky = stickyScroll.use();
  const mini = minimap.use();
  const rulerText = rulerSetting.use();
  const brackets = bracketPairColors.use();
  const unicode = unicodeHighlightSetting.use();
  const words = wordBasedSuggestions.use();
  const linked = linkedEditingSetting.use();
  const emmetOn = emmetSetting.use();
  const inlay = inlayHintsSetting.use();
  const refLens = referencesCodeLens.use();
  const implLens = implementationsCodeLens.use();
  const large = useMemo(() => isLargeFile(file.content), [file.content]);
  const mode = languageModes.use((m) => m.get(file.path)) ?? file.path;
  const conflicted = useGit().status?.files.some((f) => f.conflict && f.path === file.path) ?? false;
  const text = useRef(unsaved);
  text.current = unsaved;
  // The working file is editable, also as the new side of a diff.
  const edit = !readOnly;
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const merge = useRef<MergeView | null>(null);
  const dark = isDark(useThemeName());

  const [pick, setPick] = useState<Pick | null>(null);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    block: number;
    quote: () => void;
    saved: boolean;
  } | null>(null);
  const menuBox = useRef<HTMLSpanElement>(null);

  const openLine = (x: number, y: number) => {
    // In the split view the left side is the last commit: quote and revert by its line.
    const old = split ? document.elementFromPoint(x, y)?.closest('.cm-merge-a') : null;
    const view = old ? merge.current?.a : viewRef.current;
    const pos = view?.posAtCoords({ x, y });
    if (!view || pos == null) return;
    const l = view.state.doc.lineAt(pos);
    const removed = old ? null : document.elementFromPoint(x, y)?.closest('.cm-deletedLine');
    const quote = () => quoteLine(file.path, l.number, removed?.textContent ?? l.text);
    const now = viewRef.current?.state.doc.toString() ?? file.content;
    const block =
      !file.original || file.binary
        ? -1
        : old
          ? blockAtOld(file.original, now, l.number)
          : blockAt(file.original, now, l.number, Boolean(removed));
    if (block < 0) quote();
    else setMenu({ x, y, block, quote, saved: now === file.content });
  };
  // Revert edits the buffer as one undo step; saving writes it.
  const revert = (block: number) => {
    const view = viewRef.current;
    if (!view) return;
    const now = view.state.doc.toString();
    view.dispatch({
      changes: formatEdits(now, revertBlock(file.original, now, block)),
      userEvent: 'input.revert',
      annotations: isolateHistory.of('full'),
    });
  };
  const release = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  // Selected lines of the file (not the last commit's side of the split view) offer Add to chat.
  const readPick = (target: EventTarget) => {
    if ((target as Element).closest?.('.cd-find-host')) return;
    const view = viewRef.current;
    const old = (target as Element).closest?.('.cm-merge-a');
    // After CodeMirror's own mouseup has settled the selection.
    setTimeout(() => setPick(view && !old && view === viewRef.current ? pickOf(view, file.path) : null));
  };
  const addPick = () => {
    if (!pick) return;
    toComposer(pick.text);
    const view = viewRef.current;
    if (view) view.dispatch({ selection: { anchor: view.state.selection.main.head } });
    setPick(null);
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!diff || e.button !== 0) return;
    release();
    const { clientX: x, clientY: y } = e;
    press.current = {
      x,
      y,
      timer: setTimeout(() => {
        press.current = null;
        openLine(x, y);
      }, PRESS_MS),
    };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 8) release();
  };
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (!diff) return;
    e.preventDefault();
    release();
    openLine(e.clientX, e.clientY);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: viewRef is a ref passed in
  useEffect(() => {
    if (!host.current) return;
    const parent = host.current;
    let cancelled = false;
    let view: EditorView | null = null;
    let scroller: HTMLElement | null = null;
    const drop = () => setPick(null);
    setPick(null);
    void Promise.all([languageFor(mode), loadProjectConfig(file.path, chat)]).then(([language, project]) => {
      if (cancelled) return;
      const collapse = changesOnly ? { margin: 3, minSize: 4 } : undefined;
      const editing = edit
        ? [
            history({ joinToEvent: joinPasteFormat }),
            formatOnInput,
            keymap.of([
              {
                key: 'Mod-s',
                run: (v) => {
                  save.current?.(v.state.doc.toString());
                  return true;
                },
              },
            ]),
            formatTarget.of({ path: file.path, chat }),
            diff ? [] : blame(file.path),
            large ? [] : tsFeatures(file.path),
            large ? [] : fileLinter(file.path),
            large ? [] : markdownAuthoring(file.path),
            large ? [] : cssVarFeatures(file.path),
            large ? [] : jsonSchemaFeatures(file.path),
            inlay === 'off' || large ? [] : tsInlayHints(file.path, inlay === 'hold'),
            large || diff ? [] : tsCodeLens(file.path, { references: refLens, implementations: implLens }),
            large ? [] : tsSemanticTokens(file.path),
            words && !large && !isTsFile(file.path) ? wordCompletions : [],
            !large && !isTsFile(file.path) ? snippetCompletions : [],
            emmetOn && !large ? emmet(file.path) : [],
            linked && !large ? linkedEditing(/\.[jt]sx$/.test(file.path) ? tsLinkedRanges : undefined) : [],
            navTracker(file.path),
            shareKey ? sharedDoc(shareKey) : [],
            file.original && !diff ? changeGutter(file.original, file.path) : [],
            conflicted ? conflictMarkers : [],
            vscodeEditing(),
            keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
            EditorView.updateListener.of((u) => {
              if (u.docChanged) change.current?.(u.state.doc.toString());
            }),
          ]
        : findKeyBindings();
      const extensions = [
        lineNumbers(),
        // .cd-editor contains its layout (code.css), so tooltips are clipped to it; keep them inside the editor.
        tooltips({ tooltipSpace: (view) => view.dom.getBoundingClientRect() }),
        // A diff keeps a caret while read-only, so the keyboard can reach a line to comment on (lineComment.ts).
        EditorView.editable.of(true),
        staged ? changeGutter(file.original, file.path, true) : [],
        !edit && blameRev && !(diff && split) ? blame(file.path, blameRev) : [],
        findWidget,
        EditorView.theme({}, { dark }),
        syntaxHighlighting(classHighlighter),
        language ?? [],
        wrap ? EditorView.lineWrapping : [],
        whitespace === 'boundary' ? boundaryWhitespace : [],
        rulers(project.rulers ?? parseRulers(rulerText)),
        brackets && !large ? bracketColors : [],
        unicode && !large ? unicodeHighlight(file.path) : [],
        large ? [] : links(file.path),
        !large && hasColors(file.path) ? colorSwatches(file.path) : [],
        sticky && !diff && !large ? stickyScrollView : [],
        mini && !diff && !large ? minimapView : [],
        diff ? diffNavKeys() : [],
        diff && !split
          ? [
              unifiedMergeView({
                original: file.original,
                mergeControls: false,
                collapseUnchanged: collapse,
                diffConfig,
              }),
              deletedLineGutter,
              lineComments(file.path),
            ]
          : [],
        EditorState.phrases.of({ '$ unchanged lines': '⋯ $ unchanged lines' }),
      ];
      const status = statusInfo(
        file.path,
        file.content,
        languageName(mode),
        indentConfig(project, { spaces, size: tab }),
      );
      if (diff && split) {
        merge.current = new MergeView({
          a: {
            doc: file.original,
            extensions: [EditorState.readOnly.of(true), edit ? findKeyBindings() : [], extensions],
          },
          b: {
            doc: edit && text.current !== undefined ? text.current : file.content,
            extensions: [
              EditorState.readOnly.of(!edit),
              editing,
              extensions,
              lineComments(file.path),
              blameRev ? blame(file.path, blameRev) : [],
              status,
            ],
          },
          parent,
          collapseUnchanged: collapse,
          diffConfig,
        });
        view = merge.current.b;
        scroller = merge.current.dom;
      } else {
        const doc = edit && text.current !== undefined ? text.current : file.content;
        const own = [EditorState.readOnly.of(!edit), editing, extensions, status];
        view = new EditorView({ state: EditorState.create({ doc, extensions: own }), parent });
        scroller = view.scrollDOM;
      }
      const caret = edit ? takePendingCaret(file.path) : null;
      if (caret) placeCaret(view, caret);
      else if (line && line <= view.state.doc.lines) {
        // A review finding opens the file on its line.
        const l = view.state.doc.line(line);
        view.dispatch({
          selection: { anchor: l.from, head: l.to },
          effects: EditorView.scrollIntoView(l.from, { y: 'center' }),
        });
      } else if (scroll.current?.path === file.path) {
        scroller.scrollTop = scroll.current.top;
        const head = Math.min(scroll.current.head, view.state.doc.length);
        view.dispatch({ selection: { anchor: head } });
      }
      viewRef.current = view;
      if (edit && isActive.current) publish(view, file.path);
      scroller.addEventListener('scroll', drop, { passive: true });
    });
    return () => {
      cancelled = true;
      if (!view) return;
      scroller?.removeEventListener('scroll', drop);
      scroll.current = { path: file.path, top: scroller?.scrollTop ?? 0, head: view.state.selection.main.head };
      viewRef.current = null;
      clearActiveEditor(view);
      if (merge.current) merge.current.destroy();
      else view.destroy();
      merge.current = null;
    };
  }, [
    file,
    diff,
    readOnly,
    staged,
    blameRev,
    split,
    wrap,
    changesOnly,
    dark,
    line,
    chat,
    shareKey,
    tab,
    spaces,
    whitespace,
    sticky,
    mini,
    rulerText,
    brackets,
    unicode,
    words,
    linked,
    emmetOn,
    inlay,
    refLens,
    implLens,
    mode,
    conflicted,
  ]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: viewRef is a ref passed in
  useEffect(
    () =>
      keyOverrides.subscribe(() => {
        if (viewRef.current) rebindKeys(viewRef.current);
      }),
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: a group taking focus publishes its mounted view
  useEffect(() => {
    if (active && edit && viewRef.current) publish(viewRef.current, file.path);
  }, [active]);

  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: CodeMirror host: pointer handlers read the selection, onKeyUp reads keyboard selections */}
      <div
        className="cd-editor"
        ref={host}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => {
          release();
          readPick(e.target);
        }}
        onPointerCancel={release}
        onKeyUp={(e) => readPick(e.target)}
        onContextMenu={onContextMenu}
      />
      {pick && !menu && (
        // biome-ignore lint/a11y/noStaticElementInteractions: mousedown only keeps the editor selection; Add to chat is a button
        <span
          className="cd-addchat"
          style={cssVars({ '--x': `${pick.x}px`, '--y': `${pick.y}px` })}
          onMouseDown={(e) => e.preventDefault()}
        >
          <Button small variant="primary" icon="comment" onClick={addPick}>
            Add to chat
          </Button>
        </span>
      )}
      {menu && (
        <span className="cd-linemenu" ref={menuBox} style={cssVars({ '--x': `${menu.x}px`, '--y': `${menu.y}px` })}>
          <Menu trigger={menuBox} onClose={() => setMenu(null)}>
            <MenuItem
              icon="comment"
              onClick={() => {
                menu.quote();
                setMenu(null);
              }}
            >
              Quote line
            </MenuItem>
            {!readOnly && menu.saved && (
              <MenuItem
                icon="add"
                onClick={() => {
                  void stageChange(file.path, file.original, file.content, menu.block);
                  setMenu(null);
                }}
              >
                Stage this change
              </MenuItem>
            )}
            {((!readOnly && menu.saved) || staged) && (
              <MenuItem
                icon="remove"
                onClick={() => {
                  void unstageChange(file.path, file.original, file.content, menu.block).then(
                    () => staged && reloadIndexRev(),
                  );
                  setMenu(null);
                }}
              >
                Unstage this change
              </MenuItem>
            )}
            {edit && (
              <MenuItem
                icon="discard"
                danger
                onClick={() => {
                  revert(menu.block);
                  setMenu(null);
                }}
              >
                Revert this change
              </MenuItem>
            )}
          </Menu>
        </span>
      )}
      {edit && (
        <>
          <References />
          <CallHierarchy />
          <Problems />
          <Rename viewRef={viewRef} />
          <QuickFix viewRef={viewRef} />
          <SnippetPick viewRef={viewRef} />
          <FormatterPick viewRef={viewRef} />
          <EmmetWrap viewRef={viewRef} />
          <RestorePick viewRef={viewRef} />
        </>
      )}
      <GoToLine viewRef={viewRef} />
    </>
  );
}
