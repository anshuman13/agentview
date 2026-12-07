import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { setUi, useStore } from '../../app/store';

import { loadErrorText } from '../../../../shared/chat/loadError';
import { errText } from '../../../../shared/util';
import { useThemeName } from '../../app/theme';
import {
  Confirm,
  type ConfirmRequest,
  cssVars,
  Button,
  IconButton,
  EmptyState,
  FilterChip,
  Menu,
  MenuItem,
  Pressable,
  SearchBox,
  SectionHeader,
  ShowAll,
  Skeleton,
  toast,
} from '../../ui';
import { ago, showChat, zoom } from '../../ui/util';
import {
  SKETCH_SEARCH_MIN,
  sketchDoc,
  sketchMatches,
  sketchOpenable,
  sketchRename,
  sketchTitle,
  type SketchTheme,
} from '../../../../shared/text/sketches';
import { CopyPathItems } from '../files/CopyPathItems';
import { deleteSketch, downloadSketch, renameSketch, type SketchFile } from '../fileApi';
import { useSketch, useSketches } from './useSketches';
import '../../styles/features/wiki.css';
import '../../styles/features/meetings.css';

export type Device = 'desktop' | 'phone';

const FOLD = 5;
const SIZE: Record<Device, [number, number]> = { desktop: [1280, 800], phone: [390, 844] };

export function SketchList({
  sketches,
  onOpen,
  onChanged,
  zoomed,
}: {
  sketches: SketchFile[];
  onOpen: (name: string) => void;
  onChanged?: () => void;
  zoomed?: string | null;
}) {
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState('');
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const theme = useThemeName();
  const shown = query ? sketches.filter((s) => sketchMatches(s.name, query)) : sketches;
  const rows = all || query ? shown : shown.slice(0, FOLD);
  // The card to focus once the list shows the change: the renamed sketch, or the delete's neighbour.
  const focusAfter = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: sketches is the trigger: a new list focuses the added card
  useEffect(() => {
    const name = focusAfter.current;
    const cell = name && [...document.querySelectorAll<HTMLElement>('.sk-cell')].find((c) => c.dataset.name === name);
    if (cell) {
      focusAfter.current = null;
      cell.querySelector<HTMLElement>('.sk-card')?.focus();
    }
  }, [sketches]);
  const changed = () => onChanged?.();
  const rename = (s: SketchFile) =>
    setAsk({
      title: 'Rename sketch',
      detail: 'The sketch file gets the new name.',
      action: 'Rename',
      icon: 'edit',
      input: { value: sketchTitle(s.name), placeholder: 'Sketch name', maxLength: 120 },
      run: (to) => {
        const file = sketchRename(to);
        if (!file) return Promise.resolve(toast('Not a valid sketch name'));
        if (file === s.name) return Promise.resolve();
        return renameSketch(s.name, to).then(
          () => {
            focusAfter.current = file;
            changed();
          },
          (e) => toast(`Not renamed: ${loadError(e)}`),
        );
      },
    });
  const remove = (s: SketchFile) =>
    setAsk({
      title: `Delete ${sketchTitle(s.name)}?`,
      detail: 'The sketch file is removed. This cannot be undone.',
      action: 'Delete',
      icon: 'trash',
      run: () =>
        deleteSketch(s.name).then(
          () => {
            const i = rows.indexOf(s);
            focusAfter.current = (rows[i + 1] ?? rows[i - 1])?.name ?? null;
            changed();
          },
          (e) => toast(`Not deleted: ${loadError(e)}`),
        ),
    });
  return (
    <>
      <SectionHeader label="Sketches" count={query ? `${shown.length} of ${sketches.length}` : sketches.length} />
      {sketches.length > SKETCH_SEARCH_MIN && <SearchBox value={query} onChange={setQuery} label="Search sketches" />}
      {shown.length ? (
        <div className="tile-grid sk-grid">
          {rows.map((s) => (
            <div key={s.name} className="sk-cell" data-name={s.name}>
              <Pressable
                className="tile sk-card"
                style={s.name === zoomed ? { viewTransitionName: ZOOM } : undefined}
                onClick={() => onOpen(s.name)}
              >
                <span className="tile-cover">
                  <SketchThumb file={s} theme={theme} />
                </span>
                <span className="tile-title">{sketchTitle(s.name)}</span>
                <span className="tile-meta">{ago(s.mtime, ' ago')}</span>
              </Pressable>
              <CardMenu
                name={s.name}
                items={(close) => (
                  <>
                    <MenuItem
                      icon="edit"
                      onClick={() => {
                        close();
                        rename(s);
                      }}
                    >
                      Rename
                    </MenuItem>
                    <MenuItem
                      icon="desktop-download"
                      onClick={() => {
                        close();
                        downloadSketch(s).catch((e) => toast(`Not downloaded: ${loadError(e)}`));
                      }}
                    >
                      Download
                    </MenuItem>
                    <MenuItem
                      icon="trash"
                      danger
                      onClick={() => {
                        close();
                        remove(s);
                      }}
                    >
                      Delete
                    </MenuItem>
                  </>
                )}
              />
            </div>
          ))}
        </div>
      ) : (
        <EmptyState
          look="line"
          size="sm"
          icon="search"
          title="No sketches match"
          action={
            <Button small onClick={() => setQuery('')}>
              Clear search
            </Button>
          }
        />
      )}
      {rows.length < shown.length && <ShowAll count={shown.length} className="ov-more" onClick={() => setAll(true)} />}
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

function CardMenu({ name, items }: { name: string; items: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);
  return (
    <span className="sk-menu">
      <IconButton
        ref={btn}
        icon="kebab-horizontal"
        label={`More for ${sketchTitle(name)}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <Menu trigger={btn} onClose={close}>
          {items(close)}
        </Menu>
      )}
    </span>
  );
}

const loadError = (e: unknown) => loadErrorText(errText(e));

// The card's preview loads only once the card scrolls into view, so a long folder reads one file per visible card.
function SketchThumb({ file, theme }: { file: SketchFile; theme: SketchTheme }) {
  const box = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const size = new ResizeObserver(() => setWidth(el.clientWidth));
    size.observe(el);
    if (typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return () => size.disconnect();
    }
    const view = new IntersectionObserver(
      (e) => {
        if (e.some((x) => x.isIntersecting)) {
          setSeen(true);
          view.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    view.observe(el);
    return () => {
      size.disconnect();
      view.disconnect();
    };
  }, []);
  return (
    <span className="sk-thumb" ref={box}>
      {seen && width > 0 && <ThumbFrame file={file} theme={theme} scale={width / SIZE.desktop[0]} />}
    </span>
  );
}

export function ThumbFrame({ file, theme, scale }: { file: SketchFile; theme: SketchTheme; scale: number }) {
  const { html, problem } = useSketch(file.path);
  if (html === null || problem) return null;
  const [w, h] = SIZE.desktop;
  return (
    // biome-ignore lint/a11y/useIframeTitle: aria-label names the frame; title attributes are banned by the ui rules (enforce.test.ts)
    <iframe
      sandbox=""
      srcDoc={sketchDoc(html, theme)}
      aria-label={file.name}
      tabIndex={-1}
      aria-hidden="true"
      style={cssVars({ '--w': `${w}px`, '--h': `${h}px`, '--scale': scale })}
    />
  );
}

const ZOOM = 'sk-zoom';

const newSketch = () => {
  showChat();
  window.dispatchEvent(new CustomEvent('agentview:insert', { detail: { text: '/sketch ' } }));
};

// The sketch runs in a frame with no scripts and no access to this origin, scaled down to the pane.
// `fitWidth` scales to the stage's width only, for a stage that grows with the frame (a sheet that scrolls).
export function SketchFrame({
  name,
  html,
  device,
  theme,
  fitWidth,
}: {
  name: string;
  html: string;
  device: Device;
  theme: SketchTheme;
  fitWidth?: boolean;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const [w, h] = SIZE[device];
  const scale = box.w ? Math.min(1, box.w / w, device === 'phone' && !fitWidth ? box.h / h : 1) : 1;
  // A desktop frame fills the pane's height, so a long sketch scrolls inside it instead of ending halfway down the pane.
  const tall = device === 'desktop' && !fitWidth && box.h ? Math.max(h, Math.floor(box.h / scale)) : h;
  return (
    <div className="sk-stage" ref={stage}>
      <div
        className={`sk-device sk-${device}`}
        style={cssVars({ '--w': `${w * scale}px`, '--h': `${tall * scale}px` })}
      >
        {/* biome-ignore lint/a11y/useIframeTitle: aria-label names the frame; title attributes are banned by the ui rules (enforce.test.ts) */}
        <iframe
          sandbox=""
          srcDoc={sketchDoc(html, theme)}
          aria-label={name}
          style={cssVars({ '--w': `${w}px`, '--h': `${tall}px`, '--scale': scale })}
        />
      </div>
    </div>
  );
}

function SketchView({
  file,
  device,
  theme,
  onDevice,
  onTheme,
  onBack,
}: {
  file: SketchFile;
  device: Device;
  theme: SketchTheme;
  onDevice: (d: Device) => void;
  onTheme: (t: SketchTheme) => void;
  onBack: () => void;
}) {
  const cwd = useStore((s) => s.session.cwd);
  const { html, problem, reload } = useSketch(file.path);
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  return (
    <div className="sk-view">
      <div className="bd-head sk-head">
        <IconButton icon="arrow-left" label="Back" onClick={onBack} />
        <h2 className="bd-title" tabIndex={-1}>
          {sketchTitle(file.name)}
        </h2>
        <span className="sk-pick">
          {(['desktop', 'phone'] as const).map((d) => (
            <FilterChip key={d} on={device === d} onClick={() => onDevice(d)}>
              {d === 'desktop' ? 'Desktop' : 'Phone'}
            </FilterChip>
          ))}
        </span>
        <span className="sk-pick">
          {(['light', 'dark'] as const).map((t) => (
            <FilterChip key={t} on={theme === t} onClick={() => onTheme(t)}>
              {t === 'light' ? 'Light' : 'Dark'}
            </FilterChip>
          ))}
        </span>
        <span className="ov-more">
          <IconButton
            ref={more}
            icon="kebab-horizontal"
            label="More"
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          />
          {menu && (
            <Menu trigger={more} onClose={() => setMenu(false)}>
              <MenuItem
                onClick={() => {
                  setMenu(false);
                  setUi({ openFile: file.path, follow: false });
                }}
              >
                Open file
              </MenuItem>
              <CopyPathItems path={file.path} cwd={cwd} onDone={() => setMenu(false)} />
            </Menu>
          )}
        </span>
      </div>
      {problem ? (
        <EmptyState
          look="line"
          size="sm"
          title="Could not load the sketch"
          hint={problem === 'large' ? 'Too large to show' : 'It may have moved. Go back to the list'}
          action={
            problem === 'failed' ? (
              <Button small onClick={reload}>
                Retry
              </Button>
            ) : undefined
          }
        />
      ) : html === null ? (
        <Skeleton />
      ) : (
        <SketchFrame name={file.name} html={html} device={device} theme={theme} />
      )}
    </div>
  );
}

export function Sketches({ shown }: { shown: boolean }) {
  const { data, error, reload } = useSketches(shown);
  const [open, setOpen] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState<string | null>(null);
  const [device, setDevice] = useState<Device>('desktop');
  const [theme, setTheme] = useState<SketchTheme>(useThemeName());
  const chat = useStore((s) => s.session.id);
  const want = useStore((s) => s.ui.sketch);
  // biome-ignore lint/correctness/useExhaustiveDependencies: chat is the trigger: another chat closes the sketch
  useEffect(() => setOpen(null), [chat]);
  useEffect(() => {
    if (!want) return;
    setUi({ sketch: null });
    void reload().then((list) =>
      setOpen(
        list &&
          sketchOpenable(
            want,
            list.map((s) => s.name),
          )
          ? want
          : null,
      ),
    );
  }, [want, reload]);
  const file = data?.find((s) => s.name === open);
  const scroller = useRef<HTMLDivElement>(null);
  const listTop = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a sketch opens or closes, not on its updates
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = file ? 0 : listTop.current;
    if (file) scroller.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    else opener.current?.focus({ preventScroll: true });
  }, [!!file]);
  const openSketch = (name: string) => {
    listTop.current = scroller.current?.scrollTop ?? 0;
    opener.current = document.activeElement as HTMLElement | null;
    flushSync(() => setZoomed(name));
    zoom(() => setOpen(name));
  };
  return (
    <div className="wk">
      <div className="wk-scroll" ref={scroller}>
        <div className={file ? 'mt-page sk-page' : 'mt-page'}>
          {file && (
            <SketchView
              file={file}
              device={device}
              theme={theme}
              onDevice={setDevice}
              onTheme={setTheme}
              onBack={() => zoom(() => setOpen(null))}
            />
          )}
          {data?.length ? (
            <div className="sk-list" hidden={!!file}>
              <SketchList sketches={data} zoomed={zoomed} onOpen={openSketch} onChanged={() => void reload()} />
            </div>
          ) : data ? (
            <EmptyState
              look="line"
              icon="paintcan"
              title="No sketches yet. Ask for one with /sketch <what>"
              action={
                <Button small onClick={newSketch}>
                  New sketch
                </Button>
              }
            />
          ) : error ? (
            <EmptyState
              look="line"
              size="sm"
              icon="paintcan"
              title="Could not load sketches"
              hint={error}
              action={
                <Button small onClick={() => void reload()}>
                  Retry
                </Button>
              }
            />
          ) : (
            <Skeleton />
          )}
        </div>
      </div>
    </div>
  );
}
