import { type ReactElement, useEffect, useState, type KeyboardEvent } from 'react';
import type { TsCall } from '../../../../../shared/protocol';
import { IconButton, ListRow, SegmentedControl } from '../../../ui';
import { kindIcon } from '../nav/outlineTree';
import { loadCalls, openSpan, tsCalls, type CallDir } from './tsClient';

const DIRS = [
  { value: 'in', label: 'Callers' },
  { value: 'out', label: 'Calls' },
] as const;

const keyOf = (parent: string, c: TsCall) => `${parent}/${c.path}:${c.line}:${c.col}`;

// ⇧⌥H's panel under the editor: the functions at the caret as a tree of their callers, or of the calls they make;
// a node's children load when it opens, a click opens its call site.
export function CallHierarchy() {
  const calls = tsCalls.use();
  const [kids, setKids] = useState<Record<string, TsCall[] | 'loading'>>({});
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  const expand = (key: string, c: TsCall, dir: CallDir) => {
    if (!calls) return;
    setOpen((o) => new Set(o).add(key));
    setKids((k) => ({ ...k, [key]: 'loading' }));
    void loadCalls(calls.view, dir, c).then((list) => setKids((k) => ({ ...k, [key]: list })));
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload the roots when the request or direction changes
  useEffect(() => {
    setKids({});
    setOpen(new Set());
    for (const c of calls?.roots ?? []) expand(keyOf('', c), c, calls?.dir ?? 'in');
  }, [calls]);

  if (!calls) return null;
  const close = () => {
    tsCalls.set(null);
    calls.view.focus();
  };
  const toggle = (key: string, c: TsCall) => {
    if (!open.has(key)) return kids[key] ? setOpen(new Set(open).add(key)) : expand(key, c, calls.dir);
    const next = new Set(open);
    next.delete(key);
    setOpen(next);
  };
  const onKey = (e: KeyboardEvent, key: string, c: TsCall) => {
    if (e.key === 'Escape') close();
    else if ((e.key === 'ArrowRight' && !open.has(key)) || (e.key === 'ArrowLeft' && open.has(key))) toggle(key, c);
  };
  const rows = (items: TsCall[], parent: string, depth: number): ReactElement[] =>
    items.flatMap((c) => {
      const key = keyOf(parent, c);
      const list = kids[key];
      const shown = open.has(key);
      return [
        <ListRow
          key={key}
          size="nav"
          role="treeitem"
          aria-expanded={shown}
          indent={depth}
          expanded={shown}
          loading={list === 'loading'}
          onTwistie={() => toggle(key, c)}
          icon={kindIcon(c.kind)}
          label={c.name}
          description={`${c.path}:${c.site.line}`}
          trailing={c.count > 0 && <span className="small">{c.count === 1 ? '1 call' : `${c.count} calls`}</span>}
          onClick={() => openSpan(calls.view, { ...c.site, endLine: c.site.line, endCol: c.site.col }, true)}
          onKeyDown={(e) => onKey(e, key, c)}
          tabIndex={0}
        />,
        ...(shown && Array.isArray(list) ? rows(list, key, depth + 1) : []),
      ];
    });
  const first = calls.roots[0]?.name ?? '';
  return (
    <section className="cd-refs" aria-label="Call Hierarchy">
      <div className="cd-refs-bar">
        <span className="small" role="status">
          {calls.dir === 'in' ? `Callers of '${first}'` : `Calls from '${first}'`}
        </span>
        <span className="cd-problems-filter">
          <SegmentedControl
            label="Call direction"
            options={DIRS}
            value={calls.dir}
            onChange={(dir) => tsCalls.set({ ...calls, dir })}
          />
          <IconButton icon="close" label="Close Call Hierarchy" toolbar onClick={close} />
        </span>
      </div>
      <div className="cd-refs-list" role="tree" aria-label="Call hierarchy">
        {rows(calls.roots, '', 0)}
      </div>
    </section>
  );
}
