import { type PointerEvent, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { BranchPr, CoAuthor, GraphCommit, GraphRef } from '../../../../shared/protocol';
import { useCodeDir } from '../../app/store';
import { Avatar, ListRow, MenuItem, MenuSeparator, Tooltip, cssVars } from '../../ui';
import { Icon } from '../../ui/Icon';
import { Counts } from '../../ui/code/DiffFiles';
import { autolinks, refPr } from './github';
import type { LaneRow } from './lanes';
import { hideRef } from './useGraph';

const LANE = 12;
const ROW = 22;
const TONES = 8;

const WORK_LINE: LaneRow['lines'] = [{ half: 'bottom', from: 0, to: 0, tone: 0 }];

function draw(el: HTMLCanvasElement, row: LaneRow | undefined, hollow: boolean, width: number) {
  const g = el.getContext('2d');
  if (!g) return;
  const dpr = window.devicePixelRatio || 1;
  el.width = width * dpr;
  el.height = ROW * dpr;
  el.style.width = `${width}px`;
  el.style.height = `${ROW}px`;
  g.scale(dpr, dpr);
  const css = getComputedStyle(el);
  const tone = (lane: number) => css.getPropertyValue(`--graph-lane-${(lane % TONES) + 1}`).trim();
  const x = (lane: number) => lane * LANE + LANE / 2;
  const mid = ROW / 2;
  g.lineWidth = 1.5;
  for (const l of row?.lines ?? WORK_LINE) {
    const [y0, y1] = l.half === 'top' ? [0, mid] : [mid, ROW];
    g.strokeStyle = tone(l.tone);
    g.beginPath();
    g.moveTo(x(l.from), y0);
    g.bezierCurveTo(x(l.from), (y0 + y1) / 2, x(l.to), (y0 + y1) / 2, x(l.to), y1);
    g.stroke();
  }
  const lane = row?.lane ?? 0;
  g.beginPath();
  g.arc(x(lane), mid, hollow ? 3.5 : 4, 0, Math.PI * 2);
  g.strokeStyle = g.fillStyle = tone(lane);
  if (hollow) g.fillStyle = css.getPropertyValue('--surf-sidebar').trim();
  g.fill();
  g.stroke();
}

// The lane cell: lines through the row and the commit's dot, drawn on a canvas in the lane colour tokens.
// Without a row it is the Working Changes row: a hollow dot on lane 0 with a line down. A stash also gets a hollow dot.
function Lanes({ row, hollow = !row }: { row?: LaneRow; hollow?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const width = Math.max(1, row?.width ?? 1) * LANE;
  useLayoutEffect(() => {
    if (ref.current) draw(ref.current, row, hollow, width);
  }, [row, hollow, width]);
  return <canvas ref={ref} className="graph-lanes" aria-hidden />;
}

// Short age: 5m, 3h, 4d, 3mo, 2y.
export function age(at: number, now = Date.now()) {
  const m = Math.max(0, Math.floor((now - at) / 60_000));
  if (m < 60) return m < 1 ? 'now' : `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d`;
  return d < 365 ? `${Math.floor(d / 30)}mo` : `${Math.floor(d / 365)}y`;
}

const REF_ICON = { head: 'git-branch', branch: 'git-branch', remote: 'cloud', tag: 'tag', stash: 'git-stash' } as const;

export type AheadBehind = { ahead: number; behind: number };

const HIDE_PREFIX = { branch: 'refs/heads/', remote: 'refs/remotes/', tag: 'refs/tags/' } as const;
type HideKind = keyof typeof HIDE_PREFIX;
const hideable = (r: GraphRef): r is GraphRef & { kind: HideKind } => r.kind in HIDE_PREFIX;

// Hides a branch, remote branch or tag from the graph of this repo, until "Show Hidden Refs" in the graph's More menu.
export function HideRefItem({ kind, name }: { kind: HideKind; name: string }) {
  const cwd = useCodeDir();
  return (
    <MenuItem icon="eye-closed" onClick={() => hideRef(cwd, `${HIDE_PREFIX[kind]}${name}`)}>
      {kind === 'tag' ? 'Hide Tag' : 'Hide Branch'}
    </MenuItem>
  );
}

type RefsProps = {
  commit: GraphCommit;
  ab: AheadBehind;
  tone: number;
  prs: BranchPr[];
};

const refTip = (r: GraphRef) =>
  r.kind === 'head' ? `${r.name} (checked out)` : r.message ? `${r.name}: ${r.message}` : r.name;

function Refs({ commit, ab, tone, prs }: RefsProps) {
  if (!commit.refs.length) return null;
  return (
    <span className={`graph-refs lane-${tone}`}>
      {commit.refs.map((r) => (
        <Tooltip key={`${r.kind}:${r.name}`} text={refTip(r)}>
          <span className={`graph-ref ${r.kind}`} data-ref-kind={r.kind} data-ref-name={r.name}>
            <Icon name={REF_ICON[r.kind]} small />
            <span className="graph-ref-name">{r.name}</span>
            {r.kind === 'head' && ab.behind > 0 && (
              <span className="graph-ab">
                <Icon name="arrow-down" small />
                {ab.behind}
              </span>
            )}
            {r.kind === 'head' && ab.ahead > 0 && (
              <span className="graph-ab">
                <Icon name="arrow-up" small />
                {ab.ahead}
              </span>
            )}
            <PrChip pr={refPr(prs, r.kind, r.name)} />
          </span>
        </Tooltip>
      ))}
    </span>
  );
}

export type Stat = { add: number; del: number; files: number };

function Changes({ stat }: { stat?: Stat }) {
  if (!stat) return <span className="graph-stat" />;
  const total = stat.add + stat.del;
  return (
    <Tooltip text={`${stat.files} files, +${stat.add} -${stat.del}`}>
      <span className="graph-stat">
        <Counts a={stat.add} d={stat.del} />
        <span className="graph-bar" style={cssVars({ '--add': total ? `${(stat.add / total) * 100}%` : '0%' })} />
      </span>
    </Tooltip>
  );
}

export function CommitRow({
  commit,
  row,
  ab,
  stat,
  showStats,
  selected,
  onClick,
  menu,
  labelMenu,
  origin,
  prs = [],
  mark,
}: {
  mark?: 'match' | 'dim';
  // The branch menu of a right-clicked ref label, shown above the commit's menu.
  labelMenu?: (r: GraphRef) => ReactNode;
  origin?: string;
  prs?: BranchPr[];
  commit: GraphCommit;
  row?: LaneRow;
  ab: AheadBehind;
  stat?: Stat;
  showStats: boolean;
  selected: boolean;
  onClick: (e: { metaKey: boolean; ctrlKey: boolean }) => void;
  menu?: ReactNode;
}) {
  // The ref label last right-clicked puts its branch menu and Hide item above the commit's menu; any other press
  // clears it.
  const [refAt, setRefAt] = useState<GraphRef | null>(null);
  const press = (e: PointerEvent) => {
    const target = e.target as Element;
    if (target.closest('.lr-menu')) return;
    const label = e.button === 2 ? target.closest<HTMLElement>('.graph-ref') : null;
    const { refKind, refName } = label?.dataset ?? {};
    setRefAt(refKind && refName ? { kind: refKind as GraphRef['kind'], name: refName } : null);
  };
  return (
    <ListRow
      oneLine
      className={mark ? `graph-row graph-row-${mark}` : 'graph-row'}
      menu={
        menu && refAt && (hideable(refAt) || labelMenu?.(refAt)) ? (
          <>
            {labelMenu?.(refAt)}
            {hideable(refAt) && <HideRefItem kind={refAt.kind} name={refAt.name} />}
            <MenuSeparator />
            {menu}
          </>
        ) : (
          menu
        )
      }
      onPointerDownCapture={press}
      data-key={commit.hash}
      aria-label={`${commit.subject}, ${commit.author}, ${commit.hash.slice(0, 7)}`}
      selected={selected}
      icon={
        <>
          {row && <Lanes row={row} hollow={commit.refs[0]?.kind === 'stash'} />}
          <Refs commit={commit} ab={ab} tone={(row?.lane ?? 0) % TONES} prs={prs} />
          <Tooltip text={`${commit.author} <${commit.email}>`}>
            <Avatar name={commit.author} size="sm" />
          </Tooltip>
        </>
      }
      label={<Linked text={commit.subject} origin={origin} />}
      tip={commit.subject}
      trailing={
        <>
          {showStats && <Changes stat={stat} />}
          <Tooltip text={new Date(commit.at).toLocaleString()}>
            <span className="graph-age">{age(commit.at)}</span>
          </Tooltip>
          <span className="graph-sha">{commit.hash.slice(0, 7)}</span>
        </>
      }
      onClick={onClick}
    />
  );
}

export function WorkRow({
  count,
  selected,
  onClick,
  menu,
}: {
  count: number;
  selected: boolean;
  onClick: () => void;
  menu?: ReactNode;
}) {
  return (
    <ListRow
      oneLine
      className="graph-row graph-work"
      menu={menu}
      data-key="work"
      selected={selected}
      icon={<Lanes />}
      label="Working Changes"
      trailing={<span className="graph-work-count">+{count}</span>}
      onClick={onClick}
    />
  );
}

// Text with its `#12` and `GH-12` as links when origin is GitHub; a click opens the link and does not pick the row.
// A commit's `Co-authored-by:` people, in commit details and the blame card.
export function CoAuthors({ people }: { people?: CoAuthor[] }) {
  if (!people?.length) return null;
  return (
    <div className="co-authors" role="group" aria-label="Co-authors">
      <span>with</span>
      {people.map((p) => (
        <Tooltip key={p.email || p.name} text={p.email || p.name}>
          <span className="co-author">
            <Avatar name={p.name} size="sm" />
            {p.name}
          </span>
        </Tooltip>
      ))}
    </div>
  );
}

export function Linked({ text, origin }: { text: string; origin?: string }) {
  let at = 0;
  return autolinks(text, origin).map((p) => {
    const key = at;
    at += (typeof p === 'string' ? p : p.text).length;
    return typeof p === 'string' ? (
      p
    ) : (
      <a
        key={key}
        className="autolink"
        href={p.url}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          window.open(p.url, '_blank', 'noreferrer');
        }}
      >
        {p.text}
      </a>
    );
  });
}

// "#12" beside a branch with an open pull request; a click opens it on GitHub and does not pick the row.
export function PrChip({ pr }: { pr?: BranchPr }) {
  if (!pr) return null;
  return (
    <a
      className="pr-chip"
      aria-label={`${pr.state === 'draft' ? 'Draft pull request' : 'Pull request'} #${pr.number}`}
      href={pr.url}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        window.open(pr.url, '_blank', 'noreferrer');
      }}
    >
      #{pr.number}
    </a>
  );
}
