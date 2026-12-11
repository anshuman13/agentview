import { Marked } from 'marked';
import { diagramPlaceholder } from '../../chat/transcript/md';
import { imageUrl } from '../../chat/chatApi';
import { escapeHtml } from '../../ui/util';
import { iconHtml } from '../../ui/Icon';
import type { SpecTask } from '../../../../shared/build/specTasks';

// The markdown preview's render pipeline: markdown to block-wrapped HTML, then sanitize and decorate the DOM.
export type Heading = { id: string; text: string; depth: number };

const ALERTS: Record<string, string> = {
  note: 'info',
  tip: 'lightbulb',
  important: 'report',
  warning: 'warning',
  caution: 'error',
};
const TAGS = new Set(
  'a abbr b blockquote br button code dd del details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img input kbd li mark ol p pre s small span strong sub summary sup table tbody td tfoot th thead tr u ul'.split(
    ' ',
  ),
);
const ATTRS = new Set(
  'id class href src alt title width height align open colspan rowspan start type checked disabled data-lang data-copy data-b data-src aria-hidden aria-label'.split(
    ' ',
  ),
);

const external = (u: string) => /^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith('//');

export function resolve(base: string, href: string) {
  const dir = href.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const part of href.split('/')) {
    if (part === '..') dir.pop();
    else if (part && part !== '.') dir.push(part);
  }
  return dir.join('/');
}

export function frontmatter(text: string) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { meta: '', body: text };
  const rows = m[1]
    .split('\n')
    .map((l) => /^([\w-]+):\s*(.*)$/.exec(l))
    .filter((r): r is RegExpExecArray => Boolean(r));
  const meta = rows.length
    ? `<table class="doc-meta"><tbody>${rows.map((r) => `<tr><th>${escapeHtml(r[1])}</th><td>${escapeHtml(r[2].replace(/^["']|["']$/g, ''))}</td></tr>`).join('')}</tbody></table>`
    : '';
  return { meta, body: text.slice(m[0].length) };
}

export type MarkdownBlock = { start: number; raw: string };

// Each top-level block renders in its own wrapper with its place in the file, so it can be edited on its own.
export function toHtml(text: string) {
  const seen = new Map<string, number>();
  const md = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth, text: raw }) {
        const base =
          raw
            .toLowerCase()
            .replace(/<[^>]+>|[^\p{L}\p{N}\s_-]/gu, '')
            .trim()
            .replace(/\s+/g, '-') || 'section';
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        const id = n ? `${base}-${n}` : base;
        return `<h${depth} id="${id}"><a class="doc-anchor" href="#${id}" aria-hidden="true">#</a>${this.parser.parseInline(tokens)}</h${depth}>`;
      },
      code({ text: code, lang, raw }) {
        const diagram = diagramPlaceholder(code, lang, raw);
        if (diagram) return diagram;
        const name = (lang ?? '').split(/\s/)[0];
        return `<div class="doc-code"><div class="doc-code-bar"><span>${escapeHtml(name)}</span><button class="doc-copy ib" data-copy="" aria-label="Copy code" title="Copy code"></button></div><pre><code data-lang="${escapeHtml(name)}">${escapeHtml(code)}</code></pre></div>`;
      },
    },
  });
  const { meta, body } = frontmatter(text);
  const offset = text.length - body.length;
  const tokens = md.lexer(body);
  const blocks: MarkdownBlock[] = [];
  let at = 0;
  let html = meta;
  for (const t of tokens) {
    const pos = body.indexOf(t.raw, at);
    if (pos >= 0) at = pos + t.raw.length;
    if (t.type === 'space') continue;
    const inner = md.parser(Object.assign([t], { links: tokens.links }));
    if (pos < 0 || text.includes('\r')) html += inner;
    else html += `<div class="doc-b" data-b="${blocks.push({ start: offset + pos, raw: t.raw }) - 1}">${inner}</div>`;
  }
  return { html, blocks };
}

const dec = (s: string) => {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
};

export function clean(root: ParentNode, path: string) {
  for (const el of [...root.querySelectorAll('*')]) {
    const tag = el.tagName.toLowerCase();
    if (!TAGS.has(tag) || (tag === 'input' && el.getAttribute('type') !== 'checkbox')) {
      el.replaceWith(
        ...(['script', 'style', 'iframe', 'object', 'embed', 'template'].includes(tag) ? [] : [...el.childNodes]),
      );
      continue;
    }
    for (const a of [...el.attributes]) if (!ATTRS.has(a.name)) el.removeAttribute(a.name);
  }
  for (const a of root.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href') ?? '';
    if (href.startsWith('#')) continue;
    if (/^(https?:|mailto:)/i.test(href)) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noreferrer');
    } else if (external(href)) {
      a.removeAttribute('href');
    } else {
      const [file, hash] = href.split('#');
      const target = file ? resolve(path, dec(file)) : path;
      a.setAttribute('href', target === path && hash ? `#${hash}` : '#');
      if (target !== path) a.setAttribute('data-open', target);
    }
  }
  for (const img of root.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? '';
    if (/^https?:/i.test(src)) continue;
    if (external(src) || !src) img.removeAttribute('src');
    else img.setAttribute('src', imageUrl(resolve(path, dec(src.split(/[?#]/)[0]))));
    img.setAttribute('loading', 'lazy');
  }
  for (const input of root.querySelectorAll('input')) {
    input.setAttribute('disabled', '');
    input.closest('li')?.classList.add('doc-task');
  }
  for (const table of root.querySelectorAll('table:not(.doc-meta)')) {
    const wrap = document.createElement('div');
    wrap.className = 'doc-table';
    table.replaceWith(wrap);
    wrap.append(table);
  }
  for (const q of root.querySelectorAll('blockquote')) {
    const first = q.firstElementChild;
    const m = first?.tagName === 'P' ? /^\s*\[!(\w+)\]\s*/.exec(first.textContent ?? '') : null;
    const kind = m?.[1].toLowerCase();
    if (!first || !kind || !ALERTS[kind]) continue;
    const lead = first.firstChild;
    if (lead?.nodeType === Node.TEXT_NODE) lead.textContent = (lead.textContent ?? '').replace(/^\s*\[!\w+\]\s*/, '');
    if (!first.textContent?.trim()) first.remove();
    q.className = `doc-alert doc-alert-${kind}`;
    const title = document.createElement('div');
    title.className = 'doc-alert-title';
    title.innerHTML = `<i class="codicon codicon-${ALERTS[kind]}"></i>${kind[0].toUpperCase()}${kind.slice(1)}`;
    q.prepend(title);
  }
}

export function addStartButtons(root: ParentNode, tasks: SpecTask[]) {
  root.querySelectorAll('li.doc-task').forEach((li, i) => {
    if (!tasks[i] || tasks[i].done) return;
    const doing = tasks[i].doing;
    const start = document.createElement(doing ? 'span' : 'button');
    start.className = doing ? 'badge running doc-start' : 'bt bt-ghost bt-sm doc-start';
    if (!doing) start.dataset.task = String(i);
    start.textContent = doing ? 'In progress' : 'Start';
    li.insertBefore(start, li.querySelector(':scope > ul, :scope > ol'));
  });
}

function addEditPens(root: ParentNode) {
  for (const b of root.querySelectorAll<HTMLElement>('.doc-b')) {
    const pen = document.createElement('button');
    pen.className = 'doc-edit';
    pen.dataset.edit = b.dataset.b;
    pen.title = 'Edit this block';
    pen.innerHTML = '<i class="codicon codicon-edit"></i>';
    b.prepend(pen);
  }
}

// The finished DOM for one render: sanitized, with edit pens when the file can be saved and Start buttons on spec tasks.
export function renderDoc(html: string, path: string, tasks: SpecTask[], editable: boolean) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  clean(tpl.content, path);
  for (const b of tpl.content.querySelectorAll('.doc-copy')) b.innerHTML = iconHtml('copy');
  if (editable) addEditPens(tpl.content);
  addStartButtons(tpl.content, tasks);
  return tpl.content;
}

export const headingsOf = (el: ParentNode): Heading[] =>
  [...el.querySelectorAll<HTMLElement>('h1, h2, h3')].map((h) => ({
    id: h.id,
    text: h.textContent?.replace(/^#/, '') ?? '',
    depth: Number(h.tagName[1]),
  }));

// The index of the last heading at or above a 1-based source line, -1 before the first; fenced code and frontmatter
// lines are skipped, so the index matches the rendered document's h1-h6 in order.
export function headingIndexAt(text: string, line: number) {
  const lines = text.split('\n');
  let n = -1;
  let fence = '';
  let i = text.startsWith('---\n') || text.startsWith('---\r\n') ? lines.indexOf('---', 1) + 1 : 0;
  for (; i < Math.min(line, lines.length); i++) {
    const l = lines[i].replace(/\r$/, '');
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(l)?.[1];
    if (f && (!fence || (f[0] === fence[0] && f.length >= fence.length))) fence = fence ? '' : f;
    else if (!fence && /^ {0,3}#{1,6}(\s|$)/.test(l)) n++;
  }
  return n;
}
