import { memo, useRef, useState, type MouseEvent } from 'react';
import { useStore } from '../../../app/store';
import { Icon } from '../../../ui/Icon';
import { Button, cssVars, Menu, MenuItem, Pressable, Tooltip } from '../../../ui';
import { proposalState, usedClaimState, type Claim, type FoldRow, type Proposal } from '../rows/workFold';
import { shownWork, toggleWork } from '../../chatActions';
import { foldOpen, runningStep } from '../rows/steps';
import { useChatTranscriptView } from '../transcriptView';
import { editMarks } from '../../../../../shared/workspace/edits';
import { useAssistantTable } from '../../../hub/data';
import { setView } from '../../../hub/view';
import { MEMORY } from '../../../hub/wiki/shared';
import { replaceTarget } from '../../../../../shared/wiki/claimActions';
import { command, plural, pressable } from '../../../ui/util';

// Whether a live fold already shows the working dots, on a task row or beside the running step.
export function foldSpins(row: Extract<FoldRow, { kind: 'fold' }>, cwd: string) {
  return (
    (row.steps.length > 0 && (row.steps.some((s) => !s.done) || !!row.now)) ||
    (row.work.tools > 0 && runningStep(row.hidden, cwd) !== '')
  );
}

// The turn row menu: the claims the turn read and proposed and the memories it wrote, each left out at zero.
// Remembered opens the Memory sheet through the composer, so a read-only chat (no composer) leaves it out.
type ClaimList = 'used' | 'proposed';

export function claimItems({
  claims,
  proposed,
  remembered,
  readOnly = false,
}: {
  claims: unknown[];
  proposed: unknown[];
  remembered: unknown[];
  readOnly?: boolean;
}) {
  return [
    claims.length > 0 && {
      list: 'used' as const,
      label: `Used ${plural(claims.length, 'claim')}`,
    },
    proposed.length > 0 && {
      list: 'proposed' as const,
      label: `Proposed ${plural(proposed.length, 'claim')}`,
    },
    !readOnly &&
      remembered.length > 0 && {
        list: 'remembered' as const,
        label: `Remembered ${plural(remembered.length, 'memory', 'memories')}`,
      },
  ].filter((i) => !!i);
}

// A turn's tasks as small lines, and on the right a button that opens the turn's tool calls in their own tab.
// A finished turn shows only the tasks it marked done: the steps it never reached are no longer next.
export const Tasks = memo(function Tasks({
  row: { id, hidden, steps: all, now, thought, work, claims, proposed, remembered },
  live,
}: {
  row: Extract<FoldRow, { kind: 'fold' }>;
  live: boolean;
}) {
  const tools = work.tools;
  const marks = editMarks(work);
  const edits = [marks.add, marks.del].filter(Boolean).join(' ');
  const extra = [
    edits && `lines ${edits}`,
    claims.length > 0 && `used ${plural(claims.length, 'claim')}`,
    proposed.length > 0 && `proposed ${plural(proposed.length, 'claim')}`,
    remembered.length > 0 && `remembered ${plural(remembered.length, 'memory', 'memories')}`,
  ].filter(Boolean);
  const readOnly = useStore((s) => s.session.readOnly);
  const items = claimItems({ claims, proposed, remembered, readOnly });
  const [shown, setShown] = useState<ClaimList | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const onMenu = (e: MouseEvent) => {
    if (!items.length) return;
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY });
  };
  const cwd = useStore((s) => s.session.cwd);
  const open = shownWork.use((s) => Object.values(s).includes(id));
  const steps = live ? all : all.filter((s) => s.done);
  const done = steps.filter((s) => s.done).length;
  const current = live ? steps.find((s) => !s.done) : undefined;
  const spin = (
    <span className="tr-dots" aria-hidden="true">
      <i />
      <i />
    </span>
  );
  const doing = live ? runningStep(hidden, cwd) : '';
  const rowSpin = live && steps.length > 0 && (!!current || !!now);
  const view = useChatTranscriptView();
  const thinking = live || foldOpen(view, 'thinking') ? thought : '';
  if (!tools && !steps.length && !thinking) return null;
  return (
    <div id={`turn-work:${id}`} className="tr-steps" role="group" onContextMenu={onMenu}>
      <div className="tr-steps-head">
        {steps.length > 0 && (
          <span>{done < steps.length ? `Tasks · ${done} of ${steps.length}` : plural(steps.length, 'task')}</span>
        )}
        {tools > 0 && (
          <Tooltip
            text={`${open ? "Close this turn's tool calls" : "Open this turn's tool calls in a tab"}${extra.map((e) => `, ${e}`).join('')}`}
          >
            <Pressable className={`tr-tools${open ? ' on' : ''}`} aria-pressed={open} onClick={() => toggleWork(id)}>
              {doing ? (
                <>
                  {!rowSpin && spin}
                  <span className="tr-doing">{doing}</span>
                </>
              ) : (
                `Used ${plural(tools, 'tool')}`
              )}
              <Icon name="chevron-right" small />
            </Pressable>
          </Tooltip>
        )}
      </div>
      {thinking && <div className="tr-thought">{thinking}</div>}
      {shown === 'used' && <UsedClaims claims={claims} />}
      {shown === 'proposed' && <ProposedClaims proposed={proposed} />}
      {menu && (
        <div ref={anchor} className="ui-menu-anchor" style={cssVars({ '--x': `${menu.x}px`, '--y': `${menu.y}px` })}>
          <Menu trigger={anchor} onClose={() => setMenu(null)}>
            {items.map((i) => (
              <MenuItem
                key={i.list}
                icon={shown === i.list ? 'check' : undefined}
                onClick={() => {
                  setMenu(null);
                  if (i.list === 'remembered')
                    window.dispatchEvent(
                      new CustomEvent('agentview:memory', {
                        detail: remembered.length === 1 ? remembered[0] : undefined,
                      }),
                    );
                  else setShown(shown === i.list ? null : i.list);
                }}
              >
                {i.label}
              </MenuItem>
            ))}
          </Menu>
        </div>
      )}
      {steps.length > 0 && (
        <ul className="tr-tasks">
          {steps.map((s) => (
            <li key={s.id} className={s.done ? 'done' : s === current ? 'now' : undefined}>
              {s.done ? <Icon name="check" small /> : s === current ? spin : <Icon name="circle-large-outline" small />}
              <span>{s === current && now ? now : s.title}</span>
            </li>
          ))}
          {live && !current && now && (
            <li className="now">
              {spin}
              <span>{now}</span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
});
// The claims a turn read, each with what became of it; a claim that is not Gone opens on its wiki page, a replaced one at the end of its chain.
function UsedClaims({ claims }: { claims: Claim[] }) {
  const facts = useAssistantTable('facts');
  return (
    <ul className="tr-claims">
      {claims.map((c) => {
        const state = usedClaimState(facts, c.id);
        const note = [c.where, state].filter(Boolean).join(' · ');
        const open =
          state === 'Gone'
            ? undefined
            : pressable(() => {
                const own = facts.find((f) => f.id === c.id);
                const id = state === 'Replaced' && own ? (replaceTarget(facts, c.id, own.profile) ?? c.id) : c.id;
                setView({
                  list: 'wiki',
                  open: facts.find((f) => f.id === id)?.page_id ?? MEMORY,
                  anchor: id,
                  person: null,
                });
                command('assistant');
              });
        return (
          <li key={c.id} {...open}>
            {c.text}
            {note && <span className="tr-claim-where"> ({note})</span>}
          </li>
        );
      })}
    </ul>
  );
}

// The claims a turn proposed, each with its state in the hub mirror, and a way to Review while one waits.
function ProposedClaims({ proposed }: { proposed: Proposal[] }) {
  const facts = useAssistantTable('facts');
  const states = proposed.map((p) => proposalState(facts.find((f) => f.id === p.id)));
  return (
    <>
      <ul className="tr-claims">
        {proposed.map((p, i) => (
          <li key={p.id}>
            {p.text} <span className="tr-claim-where">({states[i]})</span>
          </li>
        ))}
      </ul>
      {states.includes('Waiting') && (
        <Button
          variant="ghost"
          small
          className="tr-review"
          onClick={() => {
            setView({
              list: 'wiki',
              open: 'review',
              anchor: null,
              person: null,
            });
            command('assistant');
          }}
        >
          Review
        </Button>
      )}
    </>
  );
}
