import { setUi } from '../../../app/store';
import { Icon } from '../../../ui/Icon';
import { relPath, type Item, type ToolUse } from './steps';
import { CopyPathItems } from '../../../workspace/files/CopyPathItems';
import { LinkAction, TranscriptBox } from './Box';

const MARKDOWN = /\.(md|markdown|mdx)$/i;

// A Markdown file's card title, the same on its doc card and on its open_file card.
const docTitle = (path: string) =>
  path
    .slice(path.lastIndexOf('/') + 1)
    .replace(MARKDOWN, '')
    .replace(/[-_]+/g, ' ');

// A Markdown file the agent wrote, shown like an artifact: a tap opens it rendered beside the chat.
export function DocCard({ it, cwd }: { it: Extract<Item, { kind: 'file' }>; cwd: string }) {
  const rel = relPath(it.path, cwd);
  const meta = it.pending
    ? 'Updating…'
    : `${it.uses[0].name === 'Write' && it.uses.length === 1 ? 'Written' : `Edited · +${it.count.add} -${it.count.del}`} · ${rel}`;
  const open = () => setUi({ openFile: rel, follow: false });
  return (
    <TranscriptBox
      id={`doc:${it.id}`}
      icon={<Icon name={it.pending ? 'loading' : 'markdown'} spin={it.pending} />}
      title={docTitle(rel)}
      meta={meta}
      action={<LinkAction label="Open" onClick={open} />}
      onOpen={open}
      menu={<CopyPathItems path={it.path} cwd={cwd} />}
    />
  );
}

// A file the chat opened in the editor with open_file; the card opens it again. A Markdown file is titled as its doc card.
export function OpenFileCard({ use, cwd }: { use: ToolUse; cwd: string }) {
  const input = (use.input ?? {}) as { path?: unknown; line?: unknown };
  const path = typeof input.path === 'string' ? input.path : '';
  const line = typeof input.line === 'number' ? input.line : null;
  const rel = relPath(path, cwd);
  const cut = rel.lastIndexOf('/');
  const open = () => setUi({ openFile: rel, openLine: line, openFrom: null, follow: false });
  return (
    <TranscriptBox
      id={`open:${use.id}`}
      icon={<Icon name={MARKDOWN.test(rel) ? 'markdown' : 'file'} />}
      title={MARKDOWN.test(rel) ? docTitle(rel) : rel.slice(cut + 1)}
      meta={`${rel.slice(0, cut + 1)}${line ? `:${line}` : ''}`}
      action={<LinkAction label="Open" onClick={open} />}
      onOpen={open}
      menu={<CopyPathItems path={path} cwd={cwd} />}
    />
  );
}
