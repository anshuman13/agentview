import { useEffect, useRef, useState } from 'react';
import type { GitRefs } from '../../../../shared/protocol';
import { errText } from '../../../../shared/util';
import { setUi } from '../../app/store';
import { Button, IconButton, Loading, QuickPick, SectionHeader, SegmentedControl, Tooltip } from '../../ui';
import { save, stored } from '../../ui/util';
import { Committed } from '../changes/Committed';
import { HIDE_WS_KEY } from '../changes/diffView';
import { type CompareMode, fetchCompare, fetchRefs } from '../graph/gitApi';
import { branchItems } from '../graph/ScmHeader';

// Two refs or commits compared; `pick` opens that side's picker first (a commit's "Compare with...").
export type CompareState = { a: string; b: string; mode: CompareMode; pick?: 'a' | 'b' };

const MODES = [
  { value: '2', label: 'a..b' },
  { value: '3', label: 'a...b' },
] as const;
export const WORKTREE = 'WORKTREE';
const short = (ref: string) => (ref === WORKTREE ? 'Working Tree' : /^[0-9a-f]{40}$/.test(ref) ? ref.slice(0, 7) : ref);

// A file of a Working Tree compare: the working file, editable, against the left side.
const openWorking = (ref: string, hash: string) => (path: string) =>
  setUi({
    openFile: path,
    openRev: { hash, path, base: hash, view: 'work', label: short(ref) },
    follow: false,
  });

type Got = { key: string; data?: Awaited<ReturnType<typeof fetchCompare>>; error?: string };

// Compare in Source Control: two ref buttons with a swap between them, a two-dot or three-dot switch, then the
// commits in b and not in a and the files changed, in the Committed patch view.
function CompareView({
  value,
  onChange,
  onClose,
}: {
  value: CompareState;
  onChange: (v: CompareState) => void;
  onClose: () => void;
}) {
  const { a, b, mode } = value;
  const [hideWs, setHideWs] = useState(() => stored(HIDE_WS_KEY, false));
  const [got, setGot] = useState<Got | null>(null);
  const [picker, setPicker] = useState<{ side: 'a' | 'b'; at: DOMRect; refs: GitRefs } | null>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => box.current?.scrollIntoView({ block: 'nearest' }), []);
  const buttons = { a: useRef<HTMLButtonElement>(null), b: useRef<HTMLButtonElement>(null) };
  const key = `${a}\n${b}\n${mode}\n${hideWs}`;
  useEffect(() => {
    let live = true;
    fetchCompare(a, b, mode, hideWs).then(
      (data) => live && setGot({ key, data }),
      (err) => live && setGot({ key, error: errText(err) }),
    );
    return () => {
      live = false;
    };
  }, [key, a, b, mode, hideWs]);

  const openPicker = (side: 'a' | 'b') => {
    const el = buttons[side].current;
    if (!el) return;
    const at = el.getBoundingClientRect();
    fetchRefs().then(
      (refs) => setPicker({ side, at, refs }),
      (err) => setGot({ key, error: errText(err) }),
    );
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: opens the asked side's picker once per request
  useEffect(() => {
    if (value.pick) {
      openPicker(value.pick);
      onChange({ ...value, pick: undefined });
    }
  }, [value.pick]);

  const shown = got?.key === key ? got : null;
  const side = (s: 'a' | 'b') => (
    <Tooltip text={s === 'a' ? 'Compare from' : 'Compare to'}>
      <Button ref={buttons[s]} variant="ghost" small icon="git-commit" onClick={() => openPicker(s)}>
        {short(value[s])}
      </Button>
    </Tooltip>
  );
  return (
    <section ref={box} className="graph graph-compare" aria-label="Compare">
      <SectionHeader label="Compare" actions={<IconButton icon="close" label="Close compare" onClick={onClose} />} />
      <div className="graph-compare-bar">
        {side('a')}
        <IconButton
          icon="arrow-swap"
          label="Swap sides"
          onClick={() => onChange({ ...value, a: b, b: a })}
          disabled={b === WORKTREE}
        />
        {side('b')}
        <SegmentedControl
          label="Compare mode"
          options={MODES}
          value={mode}
          onChange={(m) => onChange({ ...value, mode: m })}
        />
      </div>
      {shown?.error && (
        <div className="scm-error" role="alert">
          {shown.error}
        </div>
      )}
      {shown?.data && (
        <Committed
          branch={{ ...shown.data, base: a }}
          label={shown.data.commits.length ? 'Commits' : 'Files'}
          onOpen={b === WORKTREE && shown.data.from ? openWorking(a, shown.data.from) : undefined}
          hideWs={hideWs}
          onHideWs={(on) => {
            save(HIDE_WS_KEY, on);
            setHideWs(on);
          }}
        />
      )}
      {!shown && <Loading text="Comparing" />}
      {picker && (
        <QuickPick
          title={picker.side === 'a' ? 'Compare from' : 'Compare to'}
          items={[
            ...(picker.side === 'b' ? [{ value: WORKTREE, label: 'Working Tree', detail: 'Files on disk' }] : []),
            { value: 'HEAD', label: 'HEAD', detail: 'Checked out' },
            ...branchItems(picker.refs),
            ...picker.refs.tags.map((t) => ({ value: t.name, label: t.name, detail: 'Tag' })),
          ]}
          extra={(q) => (q.trim() ? [{ value: q.trim(), label: q.trim(), detail: 'Commit or ref' }] : [])}
          current={value[picker.side]}
          anchor={picker.at}
          onPick={(ref) => {
            setPicker(null);
            onChange({ ...value, [picker.side]: ref });
          }}
          onClose={() => setPicker(null)}
        />
      )}
    </section>
  );
}

// Compare while one is open.
export function Compare({
  value,
  ...rest
}: {
  value: CompareState | null;
  onChange: (v: CompareState) => void;
  onClose: () => void;
}) {
  return value ? <CompareView value={value} {...rest} /> : null;
}
