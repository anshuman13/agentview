import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { EditorView } from '@codemirror/view';
import { getState, type OpenRev, setUi, useStore } from '../app/store';
import { FOLLOW_KEY, nextChanged } from '../app/store/followLogic';
import { imageUrl } from '../chat/chatApi';
import { FILES_CHANGED, fileRequest, isDocPath } from './fileApi';
import { bufferKey, buffersOf, getBuffer, setBuffer, useBufferText, useDirty } from './editor/buffers';
import {
  afterWrite,
  applyToView,
  type FileAction,
  onFileAction,
  savedFiles,
  savePipeline,
  settingsSteps,
} from './editor/save/saveActions';
import { isStale } from './editor/tabs/hotExit';
import { wordWrap } from './editor/settings';
import { fileChat } from '../chat/fileLink';
import { Banner, Button, Confirm, type ConfirmRequest, IconButton, EmptyState, toast, Tooltip } from '../ui';
import { cx, readFlag, saveFlag } from '../ui/util';
import { isHeadRev, useRevFile } from './graph/RevisionFile';
import { RevisionStep } from './graph/RevisionStep';
import { BlameToggle } from './blame/BlameToggle';
import { RefChangesPick, RevisionPick } from './blame/HistoryItems';
import { isTablePath } from './docs/csv';
import { Breadcrumbs } from './editor/nav/Breadcrumbs';
import { isLargeFile } from './editor/largeFile';
import { editorStatus } from './editor/commands';
import { diskText, eolChanged, eolPicks, readEol, withEol } from './editor/save/eol';
import { encodingChanged, encodingPicks, noteEncoding, readEncoding, writeEncoding } from './editor/save/encoding';
import { headingIndexAt } from './docs/markdownRender';

import { saveAs } from './editor/tabs/saveAs';
import { isCompare, isUntitled, openTab, tabsOf } from './editor/tabs/tabs';
import { ComparePane } from './editor/tabs/ComparePane';
import { historyCompare, keepAgentEdit } from './editor/history/localHistory';
import {
  canDropTab,
  dragOverGroup,
  dropTab,
  focusGroup,
  getTabs,
  getTabsChat,
  keepFile,
  resetGroups,
  setTabs,
  setTabsChat,
  setDocView,
  takePreview,
  untitledSeed,
  useDocView,
  useGroups,
  useTabDrag,
  type Group,
} from './editor/tabs/tabStore';
import type { FileData } from './Editor';
import '../styles/features/code.css';

const Editor = lazy(() => import('./Editor').then((m) => ({ default: m.Editor })));
const SPLIT_KEY = 'diff-split';
const CsvTable = lazy(() => import('./docs/CsvTable').then((m) => ({ default: m.CsvTable })));
const MarkdownDoc = lazy(() => import('./docs/MarkdownDoc').then((m) => ({ default: m.MarkdownDoc })));

type FileReply = {
  content?: string;
  original?: string;
  mtime?: number;
  image?: boolean;
  binary?: boolean;
  error?: string;
  encoding?: string;
};

function useFile(path: string | null, bump: unknown, paused = false, chat?: string) {
  const [file, setFile] = useState<FileData | null>(null);
  const shown = useRef(file);
  shown.current = file;
  const [tick, setTick] = useState(0);
  const mtime = useRef<number | undefined>(undefined);
  const loaded = useRef<string | null>(null);
  const hold = useRef(paused);
  hold.current = paused;
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible' && !hold.current) setTick((n) => n + 1);
    };
    window.addEventListener('focus', refresh);
    window.addEventListener(FILES_CHANGED, refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener(FILES_CHANGED, refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: bump and tick are the triggers that read the file again
  useEffect(() => {
    // Unsaved text pauses the reloads of the shown file; a file opened again still loads once.
    if (!path || (hold.current && loaded.current === path)) return;
    if (isUntitled(path)) {
      loaded.current = path;
      const seed = untitledSeed(path);
      setFile((prev) => (prev?.path === path ? prev : { path, content: seed, original: seed }));
      return;
    }
    let cancelled = false;
    fileRequest(path, undefined, chat, { encoding: readEncoding(path) })
      .then((r) => r.json())
      .then((d: FileReply) => {
        if (cancelled) return;
        noteEncoding(path, d.encoding, d.content);
        const content = d.content === undefined ? undefined : readEol(path, d.content);
        const before = shown.current;
        if (before?.path === path && content !== undefined && before.content !== content && !before.error)
          keepAgentEdit(path, before.content, chat);
        loaded.current = path;
        mtime.current = d.mtime;
        const next: FileData = {
          path,
          content: content ?? '',
          original: withEol(d.original ?? '', 'LF'),
          image: d.image,
          binary: d.binary,
          error: d.error,
        };
        setFile((prev) =>
          prev &&
          prev.path === path &&
          prev.content === next.content &&
          prev.original === next.original &&
          prev.image === next.image &&
          prev.binary === next.binary &&
          prev.error === next.error
            ? prev
            : next,
        );
      })
      .catch(() => {
        if (!cancelled) setFile({ path, content: '', original: '', error: 'The file could not be loaded' });
      });
    return () => {
      cancelled = true;
    };
  }, [path, chat, bump, tick, paused]);
  // A save takes the written text as the disk text in place, so the editor is not rebuilt and keeps focus and undo.
  const markSaved = (text: string, m?: number) => {
    mtime.current = m;
    if (shown.current?.path === path) shown.current.content = text;
  };
  return [file?.path === path ? file : null, () => setTick((n) => n + 1), mtime, markSaved] as const;
}

const revLabel = (rev: OpenRev) => {
  const name = rev.label ?? rev.hash.slice(0, 7);
  return rev.view === 'work' ? `${name} vs working tree` : name;
};

class Guard extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? <EmptyState look="line" title="This file could not be shown" /> : this.props.children;
  }
}

function Toggle({ on, icon, title, onClick }: { on?: boolean; icon: string; title: string; onClick: () => void }) {
  return <IconButton toolbar icon={icon} label={title} on={on} onClick={onClick} />;
}

// The editor's groups: one, or two side by side after Cmd+\; the shell strip shows the right one's tabs beside group 0's.
export function CodePane() {
  const { split, focused } = useGroups();
  const drag = useTabDrag();
  return (
    <div className="cd-groups">
      {(split ? [0, 1] : [0]).map((g) => (
        // biome-ignore lint/a11y/noStaticElementInteractions: a pointer drop zone for dragged tabs; ⌃⌘← / → move them by key
        <div
          key={g}
          className={cx(
            'cd-group',
            split && focused === g && 'focused',
            drag?.over === g && drag.group !== g && 'drop-target',
          )}
          onPointerDownCapture={() => focusGroup(g as Group)}
          onFocusCapture={() => focusGroup(g as Group)}
          onDragOver={(e) => {
            if (!canDropTab(g as Group)) return;
            e.preventDefault();
            dragOverGroup(g as Group);
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && dragOverGroup(null)}
          onDrop={(e) => {
            e.preventDefault();
            dropTab(g as Group);
          }}
        >
          <GroupBody group={g as Group} focused={!split || focused === g} />
        </div>
      ))}
      <RefChangesPick />
      <RevisionPick />
    </div>
  );
}

// A compare tab shows two files side by side; any other tab is a file of its own.
function GroupBody({ group, focused }: { group: Group; focused: boolean }) {
  const other = useGroups().other.file;
  const shown = useStore((s) => s.ui.openFile);
  const path = focused ? shown : other;
  if (path && isCompare(path)) return <ComparePane path={path} focused={focused} />;
  return <GroupPane group={group} focused={focused} />;
}

function GroupPane({ group, focused }: { group: Group; focused: boolean }) {
  const other = useGroups().other;
  const shownFile = useStore((s) => s.ui.openFile);
  const openFile = focused ? shownFile : other.file;
  const shownLine = useStore((s) => s.ui.openLine);
  const openLine = focused ? shownLine : null;
  const follow = useStore((s) => s.ui.follow);
  const waiting = useStore((s) => s.ui.changed?.length ?? 0);
  const recent = useStore((s) => s.recentFiles);
  const chat = useStore((s) => s.session.id);
  const [mode, setMode] = useState<'diff' | 'file'>('diff');
  const wrapDefault = wordWrap.use();
  const [wrap, setWrap] = useState(wrapDefault);
  useEffect(() => setWrap(wrapDefault), [wrapDefault]);
  // ⌥Z Toggle Word Wrap in the focused group.
  useEffect(() => {
    if (!focused) return;
    const onCommand = (e: Event) => {
      if ((e as CustomEvent<{ id: string }>).detail.id === 'editor:toggleWrap') setWrap((w) => !w);
    };
    window.addEventListener('agentview:command', onCommand);
    return () => window.removeEventListener('agentview:command', onCommand);
  }, [focused]);
  const [changesOnly, setChangesOnly] = useState(true);
  const [split, setSplit] = useState(() => readFlag(SPLIT_KEY, false));
  const [saving, setSaving] = useState<'' | 'saving' | 'saved' | 'failed'>('');
  const [conflict, setConflict] = useState<string | null>(null);
  const [fresh, setFresh] = useState(0);
  const [compare, setCompare] = useState(false);
  const snap = historyCompare.use((s) => (focused && s?.path === openFile ? s : null));
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const key = bufferKey(chat, openFile ?? '');
  const dirty = useDirty(key);
  const preview = useDocView(group, openFile ?? '');
  const sideLine = editorStatus.use((s) => (!focused && s?.path === openFile ? s.line : null));
  // The rendered document follows unsaved text, such as typing in the other group, 150 ms after the last key.
  const typed = useBufferText(key);
  const [later, setLater] = useState({ key, text: typed });
  useEffect(() => {
    const t = setTimeout(() => setLater({ key, text: typed }), 150);
    return () => clearTimeout(t);
  }, [key, typed]);
  const docText = later.key === key ? later.text : typed;
  const readChat = useStore((s) =>
    focused ? fileChat(s.ui.openFile, s.ui.openFrom, s.live) : fileChat(other.file, other.from, s.live),
  );
  // A commit's file from Source Control: read-only, always its diff against the commit's base. View "work" is the
  // working file against that base, with the diff and file toggle of a changed file.
  const shownRev = useStore((s) => (s.ui.openRev?.path === s.ui.openFile ? s.ui.openRev : null));
  const rev = focused ? shownRev : null;
  const work = rev?.view === 'work';
  const revFile = useRevFile(rev);
  const [diskFile, reload, mtime, markSaved] = useFile(
    rev && !work ? null : openFile,
    recent[0] === openFile ? recent : null,
    dirty,
    readChat,
  );
  const workFile = useMemo(
    () => (work && diskFile && revFile ? { ...diskFile, original: revFile.original } : null),
    [work, diskFile, revFile],
  );
  const file = work ? workFile : rev ? revFile : diskFile;

  // Another file drops the save state and a Timeline comparison of a different file.
  useEffect(() => {
    setSaving('');
    setConflict(null);
    setCompare(false);
    if (historyCompare.get()?.path !== openFile) historyCompare.set(null);
  }, [openFile]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: subscribes per buffer key
  useEffect(
    () =>
      savedFiles.subscribe(() => {
        const s = savedFiles.get();
        if (s?.key === key) markSaved(s.text, s.mtime);
      }),
    [key],
  );

  const fileAction = useRef<((a: FileAction, run?: () => void) => void) | null>(null);
  useEffect(() => (focused ? onFileAction((a, run) => fileAction.current?.(a, run)) : undefined), [focused]);

  // Compare with Saved: the saved file on the left, the unsaved text on the right; a Timeline entry compares the same way.
  const large = useMemo(() => Boolean(file?.content && isLargeFile(file.content)), [file?.content]);
  const savedDiff = useMemo(() => {
    if (!diskFile) return null;
    const now = getBuffer(key)?.text ?? diskFile.content;
    if (snap) return { ...diskFile, original: snap.text, content: now };
    return compare && dirty ? { ...diskFile, original: diskFile.content, content: now } : null;
  }, [compare, dirty, diskFile, key, snap]);

  // Unsaved text read from an older version of the file, such as a buffer restored after a reload.
  // biome-ignore lint/correctness/useExhaustiveDependencies: checked when the file is read from disk
  useEffect(() => {
    const buffer = getBuffer(key);
    if (diskFile && isStale(buffer, mtime.current)) setConflict(buffer?.text ?? '');
  }, [diskFile]);

  const diffShown = useRef(false);
  const [wasDirty, setWasDirty] = useState(dirty);

  // biome-ignore lint/correctness/useExhaustiveDependencies: builds the focused group's tab list when the file or chat changes
  useEffect(() => {
    if (!focused) return;
    const same = getTabsChat() === chat;
    if (!same) resetGroups();
    const tabs = same ? getTabs() : tabsOf(recent.slice(0, 5).reverse());
    setTabsChat(chat);
    const dirtyPaths = buffersOf(chat).map((b) => b.path);
    setTabs(openFile ? openTab(tabs, openFile, takePreview(openFile), dirtyPaths) : tabs);
  }, [openFile, chat, focused]);

  // Change End of Line Sequence and Save with Encoding mark the file dirty (or clean again when the EOL pick matches
  // the disk).
  const changedEol = useRef<((text: string) => void) | null>(null);
  const pickedEol = eolPicks.use((m) => (openFile ? m.get(openFile) : undefined));
  const pickedEncoding = encodingPicks.use((m) => (openFile ? m.get(openFile) : undefined));
  useEffect(() => {
    const view = viewRef.current;
    if ((pickedEol || pickedEncoding) && view) changedEol.current?.(view.state.doc.toString());
  }, [pickedEol, pickedEncoding]);

  if (!openFile) return null;
  const setPreview = (on: boolean) => setDocView(group, openFile, on);

  // The diff against HEAD edits the same buffer as the file view.
  const canDiff = (!rev || work) && Boolean(file?.original) && (dirty || file?.original !== file?.content);
  const untitled = isUntitled(openFile);
  const isDoc = !rev && isDocPath(openFile);
  const isTable = !rev && isTablePath(openFile);
  const showDoc = preview && (isDoc || isTable);
  // Typing in the file view keeps it after the save, when the file starts to differ from HEAD; a diff stays a diff.
  if (dirty !== wasDirty) {
    setWasDirty(dirty);
    if (dirty && !diffShown.current && mode !== 'file') setMode('file');
  }
  const diff = (!!rev && !work && rev.view !== 'file') || (canDiff && mode === 'diff' && !showDoc);
  diffShown.current = diff || Boolean(savedDiff);
  // A commit's file or its diff: blamed at that commit, on the new side of the diff.
  const blameRev = rev && !work && rev.hash !== 'INDEX' ? rev.hash : undefined;

  const onChange = (text: string) => {
    if (!file) return;
    const base = getBuffer(key)?.mtime ?? mtime.current;
    const same = text === file.content && !eolChanged(openFile) && !encodingChanged(openFile);
    setBuffer(key, same ? null : { text, mtime: base, from: readChat });
    if (!same) keepFile(openFile);
  };
  changedEol.current = onChange;

  const saveText = async (text: string, force = false) => {
    if (!openFile) return false;
    setSaving('saving');
    try {
      const base = getBuffer(key)?.mtime ?? mtime.current;
      const body = diskText(openFile, text);
      const r = await fileRequest(openFile, { method: 'PUT', body }, readChat, {
        mtime: base,
        force,
        encoding: writeEncoding(openFile),
      });
      if (r.status === 409) {
        setSaving('');
        setConflict(text);
        return false;
      }
      setConflict(null);
      const reply = (await r.json().catch(() => null)) as { mtime?: number; error?: string } | null;
      if (!r.ok) throw new Error(reply?.error ?? 'Save failed');
      afterWrite(key, text, reply?.mtime);
      setSaving('saved');
      reload();
      setTimeout(() => setSaving((s) => (s === 'saved' ? '' : s)), 1500);
      return true;
    } catch (e) {
      setSaving('failed');
      toast(`Not saved: ${(e as Error).message}`);
      return false;
    }
  };
  // Code actions on save and Format on save run first; a failed step still saves.
  const saveEdited = async (text: string) => {
    if (untitled) return Boolean(await saveAs(chat, openFile, text, readChat));
    const view = viewRef.current;
    if (!view || view.state.readOnly) return saveText(text);
    return savePipeline(text, settingsSteps({ path: openFile, chat: readChat }), (out) => {
      applyToView(key, text, out);
      return saveText(out);
    });
  };
  const saveNow = () => {
    const view = viewRef.current;
    if (view) void saveEdited(view.state.doc.toString());
  };

  const reloadFromDisk = () => {
    setConflict(null);
    setCompare(false);
    setBuffer(key, null);
    setFresh((n) => n + 1);
    reload();
  };
  const name = openFile.split('/').pop();
  const runGitAction = (run?: () => void) => {
    if (run)
      return setAsk({
        title: 'Revert selected lines?',
        detail: `The selected changes in ${name} go back to the last commit. Undo brings them back.`,
        action: 'Revert',
        run: async () => run(),
      });
    if (!canDiff) return toast(`${name} has no changes`);
    setPreview(false);
    setMode('diff');
  };
  const runFileAction = (a: FileAction) => {
    if (a === 'saveAs') {
      const view = viewRef.current;
      const text = view?.state.doc.toString();
      if (text !== undefined && !view?.state.readOnly) void saveAs(chat, openFile, text, readChat);
      return;
    }
    if (a === 'compare') return dirty ? setCompare(true) : toast(`${name} has no unsaved changes`);
    if (!dirty) return reloadFromDisk();
    setAsk({
      title: `Revert ${name}?`,
      detail: 'The file goes back to the text on disk and your unsaved changes are lost.',
      action: 'Revert',
      run: async () => reloadFromDisk(),
    });
  };
  fileAction.current = (a, run) => (a === 'openChanges' || a === 'revertRanges' ? runGitAction(run) : runFileAction(a));

  return (
    <div className="cd-pane">
      <div className="cd-bar">
        <Breadcrumbs path={openFile} rev={rev ? revLabel(rev) : undefined} />
        {large && !showDoc && (
          <Tooltip
            text="Bracket pair colors, minimap, sticky scroll and TypeScript features are off over 2 MB or 50,000 lines"
            placement="bottom"
          >
            <span className="cd-large">Large file: some features are off</span>
          </Tooltip>
        )}
        <div className="cd-actions">
          {isDoc && (
            <Toggle
              on={showDoc}
              icon="open-preview"
              title={showDoc ? 'Show the Markdown source' : 'Show the rendered document'}
              onClick={() => setPreview(!showDoc)}
            />
          )}
          {isTable && (
            <Toggle
              on={showDoc}
              icon="table"
              title={showDoc ? 'Show the raw text' : 'Show as a table'}
              onClick={() => setPreview(!showDoc)}
            />
          )}
          {canDiff && (
            <Toggle
              on={diff}
              icon="diff"
              title={work ? 'Show the change against the compared commit' : 'Show the change against the last commit'}
              onClick={() => {
                setPreview(false);
                setMode(diff ? 'file' : 'diff');
              }}
            />
          )}
          {savedDiff && (
            <Toggle
              on
              icon="diff"
              title={snap ? `Close the comparison with ${snap.label}` : 'Close Compare with Saved'}
              onClick={() => {
                setCompare(false);
                historyCompare.set(null);
              }}
            />
          )}
          {focused && openFile && (!rev || isHeadRev(rev) || (!rev.view && !rev.label)) && (
            <RevisionStep path={openFile} rev={rev ?? undefined} />
          )}
          {(diff || savedDiff) && (
            <Toggle
              on={split}
              icon="split-horizontal"
              title={split ? 'Show the change inline' : 'Show the change side by side'}
              onClick={() => {
                saveFlag(SPLIT_KEY, !split);
                setSplit(!split);
              }}
            />
          )}
          {(diff || savedDiff) && (
            <Toggle on={changesOnly} icon="fold" title="Changes only" onClick={() => setChangesOnly(!changesOnly)} />
          )}
          {(!diff || blameRev) && !showDoc && !untitled && <BlameToggle />}
          {!showDoc && <Toggle on={wrap} icon="word-wrap" title="Word wrap" onClick={() => setWrap(!wrap)} />}
          {(dirty || saving) && !showDoc && (
            <Button
              small
              variant="primary"
              title="Save (Cmd+S)"
              loading={saving === 'saving'}
              disabled={saving === 'saving' || !dirty}
              onClick={saveNow}
            >
              {saving === 'saving'
                ? 'Savingâ¦'
                : saving === 'failed'
                  ? 'Save failed'
                  : saving === 'saved'
                    ? 'Saved'
                    : 'Save'}
            </Button>
          )}
          {waiting > 0 && (
            <Button small title="Open the next file Claude changed" onClick={() => setUi(nextChanged(getState().ui))}>
              {waiting} more changed
            </Button>
          )}
          <Toggle
            on={follow}
            icon="eye"
            title="Follow the agent's edits"
            onClick={() => {
              saveFlag(FOLLOW_KEY, !follow);
              setUi({ follow: !follow });
            }}
          />
        </div>
      </div>
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
      {conflict !== null && (
        <Banner
          look="warn"
          action={
            <>
              <Button small onClick={reloadFromDisk}>
                Reload
              </Button>
              <Button small onClick={() => void saveText(conflict, true)}>
                Overwrite
              </Button>
            </>
          }
        >
          Changed on disk
        </Banner>
      )}
      {file?.error && (
        <EmptyState
          look="line"
          title={file.error === 'path outside project' ? 'This file is outside the project folder' : file.error}
        />
      )}
      {file?.sides && (
        <div className="cd-image cd-image-sides">
          {file.sides.before && <img src={file.sides.before} alt={`${file.path} before`} />}
          {file.sides.after && <img src={file.sides.after} alt={file.path} />}
        </div>
      )}
      {file?.image && !file.sides && (
        <div className="cd-image">
          <img src={imageUrl(file.path, readChat)} alt={file.path} />
        </div>
      )}
      {file?.binary && <EmptyState look="line" title="Binary file" />}
      {file && !file.error && !file.image && !file.binary && (
        <Guard
          key={`${file.path}:${showDoc}:${fresh}:${rev?.hash ?? ''}:${rev?.view ?? ''}:${Boolean(savedDiff)}:${snap?.id ?? ''}`}
        >
          <Suspense fallback={null}>
            {savedDiff ? (
              <Editor
                file={savedDiff}
                diff
                split={split}
                wrap={wrap}
                changesOnly={changesOnly}
                viewRef={viewRef}
                active={focused}
                shareKey={key}
                unsaved={getBuffer(key)?.text}
                onChange={onChange}
                chat={readChat}
                onSave={(t) => void saveEdited(t)}
              />
            ) : showDoc ? (
              isTable ? (
                <CsvTable path={file.path} text={docText ?? file.content} />
              ) : (
                <MarkdownDoc
                  path={file.path}
                  text={docText ?? file.content}
                  onSave={docText === undefined ? saveText : undefined}
                  heading={sideLine === null ? undefined : headingIndexAt(docText ?? file.content, sideLine)}
                />
              )
            ) : (
              <Editor
                file={file}
                diff={diff}
                readOnly={Boolean(rev) && !work}
                staged={rev?.hash === 'INDEX'}
                blameRev={blameRev}
                split={split}
                wrap={wrap}
                changesOnly={changesOnly}
                line={openLine}
                viewRef={viewRef}
                active={focused}
                shareKey={key}
                unsaved={getBuffer(key)?.text}
                onChange={onChange}
                chat={readChat}
                onSave={(t) => void saveEdited(t)}
              />
            )}
          </Suspense>
        </Guard>
      )}
    </div>
  );
}
