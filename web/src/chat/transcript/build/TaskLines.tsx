import { memo, useRef, useState, type MouseEvent } from 'react';
import { useStore } from '../../../app/store';
import { Button, cssVars, Menu, MenuItem } from '../../../ui';
import { TurnSteps } from '../timeline/Timeline';
import { proposalState, usedClaimState, type Claim, type FoldRow, type Proposal } from '../rows/workFold';
import { foldOpen, runningStep } from '../rows/steps';
import { useChatTranscriptView } from '../transcriptView';
import { editMarks } from '../../../../../shared/workspace/edits';
import { useAssistantTable } from '../../../hub/data';
import { setView } from '../../../hub/view';
import { MEMORY } from '../../../hub/wiki/shared';
import { replaceTarget } from '../../../../../shared/wiki/claimActions';
import { command, plural, pressable } from '../../../ui/util';

// Whether a live fold already shows the working dots, beside the running step.
export function foldSpins(row: Extract<FoldRow, { kind: 'fold' }>, cwd: string) {
  return row.work.tools > 0 && runningStep(row.hidden, cwd) !== '';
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

// A turn's tool steps as a timeline. Its tasks are in the chat header's dropdown, not repeated above the steps.
export const Tasks = memo(function Tasks({
  row: { id, hidden, thought, work, claims, proposed, remembered },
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
  ].filter((e): e is string => Boolean(e));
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
  const view = useChatTranscriptView();
  const thinking = live || foldOpen(view, 'thinking') ? thought : '';
  if (!tools && !thinking) return null;
  return (
    <div id={`turn-work:${id}`} className="tr-steps" role="group" onContextMenu={onMenu}>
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
      <TurnSteps id={id} hidden={hidden} work={work} live={live} extra={extra} />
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
