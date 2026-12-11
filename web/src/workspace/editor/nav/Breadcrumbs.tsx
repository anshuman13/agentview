import { Fragment, useState, type MouseEvent } from 'react';
import { setUi } from '../../../app/store';
import { Icon } from '../../../ui/Icon';
import { Pressable, QuickPick, Tooltip } from '../../../ui';
import { listDir } from '../../fileApi';
import { FileIcon } from '../../files/FileIcon';
import type { TreeEntry } from '../../files/useFileTree';
import { editorStatus, type Scope } from '../commands';

type Pick =
  | { kind: 'dir'; dir: string; entries: TreeEntry[]; anchor: DOMRect }
  | { kind: 'symbols'; symbols: Scope[]; current: number; anchor: DOMRect };

const DIR = 'dir:';
const anchorOf = (e: MouseEvent) => (e.currentTarget as HTMLElement).getBoundingClientRect();

// The path crumbs, then the symbol path at the caret (scopes.ts). A folder or the file lists the folder's entries;
// a symbol lists the file's top-level symbols. Picking one opens the file or jumps to the symbol.
export function Breadcrumbs({ path, rev }: { path: string; rev?: string }) {
  const status = editorStatus.use();
  const [pick, setPick] = useState<Pick | null>(null);
  const parts = path.split('/');
  const scopes = !rev && status?.path === path ? status.scopes : [];

  const showDir = (dir: string, anchor: DOMRect) =>
    void listDir(dir)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((entries: TreeEntry[] | null) => entries && setPick({ kind: 'dir', dir, entries, anchor }));
  const showSymbols = (current: Scope, anchor: DOMRect) => {
    const view = status?.view;
    if (!view) return;
    void import('./scopes').then((m) =>
      setPick({ kind: 'symbols', symbols: m.topScopes(view.state), current: current.from, anchor }),
    );
  };
  const close = () => {
    setPick(null);
    status?.view.focus();
  };

  return (
    <div className="cd-crumbs">
      <Tooltip text={rev ? `${path} at ${rev}` : path}>
        <span className="cd-crumb-path">
          {parts.map((p, i) => {
            const file = i === parts.length - 1;
            const dir = parts.slice(0, file ? i : i + 1).join('/');
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: path segments are fixed text with no state
              <Fragment key={i}>
                {i > 0 && <Icon name="chevron-right" small />}
                <Pressable className="cd-crumb" onClick={(e) => showDir(dir, anchorOf(e))}>
                  {file && <FileIcon name={p} />}
                  <span className="cd-crumb-name">
                    {p}
                    {rev && file && ` (${rev})`}
                  </span>
                </Pressable>
              </Fragment>
            );
          })}
        </span>
      </Tooltip>
      {scopes.map((s) => (
        <Fragment key={s.from}>
          <Icon name="chevron-right" small />
          <Pressable className="cd-crumb cd-symbol" onClick={(e) => showSymbols(s, anchorOf(e))}>
            <Icon name={s.icon} small />
            {s.name}
          </Pressable>
        </Fragment>
      ))}
      {pick?.kind === 'dir' && (
        <QuickPick
          title={pick.dir ? `Files in ${pick.dir}` : 'Files'}
          anchor={pick.anchor}
          current={parts.join('/')}
          items={pick.entries
            .filter((e) => !e.hidden)
            .map((e) => {
              const full = pick.dir ? `${pick.dir}/${e.name}` : e.name;
              return { value: e.dir ? DIR + full : full, label: e.dir ? `${e.name}/` : e.name };
            })}
          onPick={(v) => {
            if (v.startsWith(DIR)) return showDir(v.slice(DIR.length), pick.anchor);
            setPick(null);
            setUi({ openFile: v, follow: false });
          }}
          onClose={close}
        />
      )}
      {pick?.kind === 'symbols' && (
        <QuickPick
          title="Go to Symbol"
          anchor={pick.anchor}
          current={String(pick.symbols.find((s) => s.from <= pick.current && pick.current <= s.to)?.from ?? '')}
          items={pick.symbols.map((s) => ({
            value: String(s.from),
            label: `${'  '.repeat(s.depth)}${s.name}`,
            detail: `Ln ${s.line}`,
          }))}
          onPick={(v) => {
            const view = status?.view;
            setPick(null);
            if (view) void import('./scopes').then((m) => m.jumpTo(view, Number(v)));
          }}
          onClose={close}
        />
      )}
    </div>
  );
}
