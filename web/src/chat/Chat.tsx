import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { Token } from './transcript/md';
import { copyText as copyToClipboard } from '../ui/util';
import { flashCopied } from '../ui/Button';
import { getState, notice, setUi } from '../app/store';
import { runInTerminal } from './chatApi';
import { fileLinkUi } from './fileLink';
import { CopyPathMenu, type MenuPoint } from '../workspace/files/CopyPathItems';
import { cachedHtml, mdKey, storeHtml } from './transcript/mdCache';
import { highlightCodeIn } from '../ui/code/codeHighlight';
import { mountDiagramsIn } from './transcript/diagram/diagramMount';
import { fadeRanges, nextTails, wrapRanges, type Tail } from './transcript/streamFade';

export { Composer } from './composer/Composer';

// marked loads beside the chat; until it arrives a message shows as plain text.
type Md = typeof import('./transcript/md');
let loaded: Md | null = null;
const loading = import('./transcript/md').then((m) => (loaded = m));

function useMd() {
  const [m, setM] = useState(loaded);
  useEffect(() => {
    if (!m) void loading.then(setM);
  }, [m]);
  return m;
}

function onCopy(e: MouseEvent<HTMLDivElement>) {
  const link = (e.target as HTMLElement).closest<HTMLElement>('[data-open]');
  if (link) {
    e.preventDefault();
    return setUi(fileLinkUi(link.dataset.open ?? '', Number(link.dataset.line), getState().session));
  }
  const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-copy], [data-run]');
  if (!btn) return;
  const code = btn.closest('.md-code')?.querySelector('code')?.textContent ?? '';
  if (btn.dataset.run !== undefined) return void runInTerminal(code.trim()).catch(() => notice('Terminal unavailable'));
  void copyToClipboard(code).then(
    () => flashCopied(btn),
    () => notice('Copy failed'),
  );
}

function enhance(el: HTMLElement) {
  const stopHighlight = highlightCodeIn(el);
  const sweep = mountDiagramsIn(el, true);
  return () => {
    stopHighlight();
    sweep();
  };
}

const reduceMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

const Block = memo(
  function Block({ m, token, fade, fresh }: { m: Md; token: Token; fade?: boolean; fresh?: boolean }) {
    const html = m.md.parser([token]);
    const ref = useRef<HTMLDivElement>(null);
    const tails = useRef<{ tails: Tail[]; len: number | null }>({ tails: [], len: fresh ? 0 : null });
    // biome-ignore lint/correctness/useExhaustiveDependencies: html is the trigger: new markdown needs enhancing again
    useLayoutEffect(() => (ref.current ? enhance(ref.current) : undefined), [html]);
    // biome-ignore lint/correctness/useExhaustiveDependencies: html is the trigger: a streamed chunk starts its fade
    useLayoutEffect(() => {
      const el = ref.current;
      if (!el || !fade || reduceMotion?.matches) return;
      const len = el.textContent?.length ?? 0;
      const now = performance.now();
      const next = nextTails(tails.current.tails, tails.current.len, len, now);
      tails.current = { tails: next, len };
      wrapRanges(el, fadeRanges(next, len, now));
    }, [html, fade]);
    return <div ref={ref} className="md-b" dangerouslySetInnerHTML={{ __html: html }} />;
  },
  (a, b) => a.token.raw === b.token.raw && a.fade === b.fade,
);

export function Markdown({
  text,
  id,
  files = true,
  fade,
  fresh,
}: {
  text: string;
  id?: string;
  files?: boolean;
  fade?: boolean;
  fresh?: boolean;
}) {
  const m = useMd();
  const born = useRef(fresh);
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const onMenu = (e: MouseEvent<HTMLDivElement>) => {
    const link = (e.target as HTMLElement).closest<HTMLElement>('[data-open]');
    if (!link) return;
    e.preventDefault();
    setMenu({ path: link.dataset.open ?? '', x: e.clientX, y: e.clientY });
  };
  const copyMenu = menu && (
    <CopyPathMenu path={menu.path} cwd={getState().session.cwd} at={menu} onClose={() => setMenu(null)} />
  );
  const html = useMemo(() => {
    if (!m || !id) return null;
    const key = mdKey(id, text);
    const hit = cachedHtml(key);
    if (hit !== undefined) return hit;
    const parts = m.splitBlocks(text);
    const out = parts ? m.renderBlocks(parts) : (m.md.parse(text, { async: false }) as string);
    storeHtml(key, out);
    return out;
  }, [m, id, text]);
  const blocks = useMemo(() => (m && files && html === null ? m.splitBlocks(text) : null), [m, files, html, text]);
  // Blocks past the count at the first render arrived while this message was on screen, so their first chunk fades too.
  // A fresh message (one that arrived while its chat was showing) counts none, so its opening words fade.
  const seen = useRef<number | null>(null);
  if (blocks && seen.current === null) seen.current = born.current ? 0 : blocks.length;
  const box = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reenhances whenever the rendered markdown changes
  useLayoutEffect(() => (box.current && !blocks ? enhance(box.current) : undefined), [m, files, html, blocks, text]);
  if (!m) return <div className="md md-plain">{text}</div>;
  if (!files)
    return (
      // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: delegated clicks from the rendered links and buttons, which take Enter themselves
      <div
        ref={box}
        className="md"
        onClick={onCopy}
        dangerouslySetInnerHTML={{ __html: m.mdNoFiles.parse(text, { async: false }) as string }}
      />
    );
  let body: ReactNode;
  if (html !== null)
    body = (
      // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: delegated clicks from the rendered links and buttons, which take Enter themselves
      <div
        ref={box}
        className="md"
        onClick={onCopy}
        onContextMenu={onMenu}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  else if (!blocks)
    body = (
      // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: delegated clicks from the rendered links and buttons, which take Enter themselves
      <div
        ref={box}
        className="md"
        onClick={onCopy}
        onContextMenu={onMenu}
        dangerouslySetInnerHTML={{ __html: m.md.parse(text, { async: false }) as string }}
      />
    );
  else
    body = (
      // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: delegated clicks from the rendered links and buttons, which take Enter themselves
      <div className="md" onClick={onCopy} onContextMenu={onMenu}>
        {blocks.map((t, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: blocks only grow at the end while streaming; the index is the block, and keeps its fade state
          <Block key={i} m={m} token={t} fade={fade} fresh={i >= (seen.current ?? 0)} />
        ))}
      </div>
    );
  return (
    <>
      {body}
      {copyMenu}
    </>
  );
}
