import { useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { highlightCodeIn } from '../../ui/code/codeHighlight';
import { mountDiagramsIn } from '../../chat/transcript/diagram/diagramMount';
import { isSpecPath, specProgress, specTasks, startTaskPrompt } from '../../../../shared/build/specTasks';
import { sendToChat, setUi } from '../../app/store';
import { track } from '../../app/featureUse';
import { Button, SectionHeader, toast } from '../../ui';
import { DocAsk, BlockEditor, useSelectionAsk } from './DocEdit';
import { replaceBlock } from '../../../../shared/wiki/docEdit';
import { copyText } from '../../ui/util';
import { flashCopied } from '../../ui/Button';
import { headingsOf, renderDoc, toHtml, type MarkdownBlock, type Heading } from './markdownRender';
import '../../styles/features/doc.css';

export function copyCode(t: Element) {
  const copy = t.closest<HTMLElement>('[data-copy]');
  if (copy)
    void copyText(copy.closest('.doc-code')?.querySelector('code')?.textContent ?? '').then(
      () => flashCopied(copy),
      () => toast('Copy failed'),
    );
  return Boolean(copy);
}

// The heading whose top has scrolled past the top of the box, for the outline highlight.
function useActiveHeading(scroller: RefObject<HTMLDivElement | null>, headings: Heading[]) {
  const [active, setActive] = useState('');
  // biome-ignore lint/correctness/useExhaustiveDependencies: the scroller is a ref that stays the same element
  useEffect(() => {
    const box = scroller.current;
    if (!box || headings.length < 2) return;
    const onScroll = () => {
      const limit = box.getBoundingClientRect().top + 80;
      let id = headings[0].id;
      for (const h of headings) {
        const node = document.getElementById(h.id);
        if (node && node.getBoundingClientRect().top <= limit) id = h.id;
      }
      setActive(id);
    };
    onScroll();
    box.addEventListener('scroll', onScroll, { passive: true });
    return () => box.removeEventListener('scroll', onScroll);
  }, [headings]);
  return active;
}

// One block at a time is edited in place: the block hides and a host element after it holds the editor.
function useBlockEdit(text: string, blocks: MarkdownBlock[], onSave?: (text: string) => Promise<boolean>) {
  const [edit, setEdit] = useState<{ i: number; host: HTMLElement } | null>(null);
  const open = (pen: HTMLElement) => {
    // biome-ignore lint/style/noNonNullAssertion: the pen button sits inside its block element
    const block = pen.parentElement!;
    const host = document.createElement('div');
    host.className = 'doc-b-edit';
    block.after(host);
    block.hidden = true;
    edit?.host.previousElementSibling?.removeAttribute('hidden');
    edit?.host.remove();
    setEdit({ i: Number(pen.dataset.edit), host });
  };
  const close = () => {
    if (!edit) return;
    edit.host.previousElementSibling?.removeAttribute('hidden');
    edit.host.remove();
    setEdit(null);
  };
  const save = async (value: string) => {
    const next = edit && replaceBlock(text, blocks[edit.i], value);
    if (next == null) return toast('The file changed while you edited. Copy your text and try again.');
    if (next === text) return close();
    if (await onSave?.(next)) close();
  };
  const block = edit && blocks[edit.i];
  const editor =
    edit && block ? createPortal(<BlockEditor raw={block.raw} onSave={save} onCancel={close} />, edit.host) : null;
  return { editor, open, reset: () => setEdit(null) };
}

function DocOutline({ headings, active, jump }: { headings: Heading[]; active: string; jump: (id: string) => void }) {
  return (
    <nav className="doc-outline">
      <div className="doc-outline-title">On this page</div>
      {headings.map((h) => (
        <a
          key={h.id}
          className={`doc-outline-link d${h.depth}${h.id === active ? ' on' : ''}`}
          href={`#${h.id}`}
          onClick={(e) => {
            e.preventDefault();
            jump(h.id);
          }}
        >
          {h.text}
        </a>
      ))}
    </nav>
  );
}

export function MarkdownDoc({
  path,
  text,
  onSave,
  heading,
}: {
  path: string;
  text: string;
  onSave?: (text: string) => Promise<boolean>;
  heading?: number;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLElement>(null);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const active = useActiveHeading(scroller, headings);
  const last = useRef(path);
  const tasks = useMemo(() => (isSpecPath(path) ? specTasks(text) : []), [path, text]);
  const rendered = useMemo(() => toHtml(text), [text]);
  const edit = useBlockEdit(text, rendered.blocks, onSave);
  const ask = useSelectionAsk(body, scroller);

  // biome-ignore lint/correctness/useExhaustiveDependencies: renders on new html; onSave matters only as present or not
  useEffect(() => {
    const el = body.current;
    const box = scroller.current;
    if (!el || !box) return;
    const top = last.current === path ? box.scrollTop : 0;
    last.current = path;
    const doc = renderDoc(rendered.html, path, tasks, Boolean(onSave));
    edit.reset();
    el.replaceChildren(doc);
    box.scrollTop = top;
    setHeadings(headingsOf(el));
    const unhighlight = highlightCodeIn(el);
    const sweep = mountDiagramsIn(el);
    return () => {
      unhighlight();
      sweep();
    };
  }, [path, rendered, tasks, Boolean(onSave)]);

  // A side preview scrolls to the heading at the source caret.
  useEffect(() => {
    if (heading !== undefined && heading >= 0)
      body.current?.querySelectorAll('h1, h2, h3, h4, h5, h6')[heading]?.scrollIntoView({ block: 'start' });
  }, [heading]);

  const jump = (id: string) =>
    body.current?.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start' });

  const followLink = (e: MouseEvent, a: HTMLAnchorElement) => {
    const href = a.getAttribute('href') ?? '';
    if (a.dataset.open) {
      e.preventDefault();
      setUi({ openFile: a.dataset.open });
    } else if (href.startsWith('#')) {
      e.preventDefault();
      if (href.length > 1) jump(decodeURIComponent(href.slice(1)));
    }
  };

  const onClick = (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    const pen = t.closest<HTMLElement>('[data-edit]');
    if (pen) return edit.open(pen);
    const tapped = t.closest<HTMLElement>('.doc-b');
    for (const b of body.current?.querySelectorAll('.doc-b.tap') ?? []) if (b !== tapped) b.classList.remove('tap');
    tapped?.classList.add('tap');
    const start = t.closest<HTMLElement>('[data-task]');
    if (start) {
      track('action:startTask');
      return sendToChat(startTaskPrompt(tasks[Number(start.dataset.task)], path));
    }
    if (copyCode(t)) return;
    const a = t.closest('a');
    if (a) followLink(e, a);
  };

  const outline = headings.filter((h) => h.depth > 1);

  return (
    <div className="doc-scroll" ref={scroller}>
      {edit.editor}
      {ask.at && <DocAsk path={path} at={ask.at} onDone={ask.clear} open={ask.open} />}
      {tasks.length > 0 && (
        <SectionHeader
          label="Tasks"
          count={specProgress(tasks)}
          meta={
            tasks.some((t) => !t.done) && (
              <Button
                small
                icon="run-all"
                onClick={() => {
                  track('action:buildAll');
                  sendToChat(`/build ${path}`);
                }}
              >
                Build all
              </Button>
            )
          }
        />
      )}
      <div className="doc-layout">
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: delegated clicks from the edit pens, Start buttons and links, which take Enter themselves */}
        <article className="doc" ref={body} onClick={onClick} />
        {outline.length >= 3 && <DocOutline headings={outline} active={active} jump={jump} />}
      </div>
    </div>
  );
}
