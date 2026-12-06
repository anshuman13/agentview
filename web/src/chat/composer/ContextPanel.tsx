import { useEffect, type RefObject } from 'react';
import { send, useStore } from '../../app/store';
import { compact } from '../chatActions';
import { can } from '../capabilitiesLogic';
import { cssVars, Menu, MenuItem } from '../../ui';
import { contextPanel, type ContextRow } from './composerLogic';

const tone = (r: ContextRow) =>
  r.tone !== null ? `var(--chart-${(r.tone % 6) + 1})` : r.kind === 'buffer' ? 'var(--fg-muted)' : 'var(--border)';

export function ContextPanel({ trigger, onClose }: { trigger: RefObject<HTMLElement | null>; onClose: () => void }) {
  const s = useStore((st) => st.session);
  const rowsToo = can(s.capabilities, 'contextUsage');
  useEffect(() => {
    if (rowsToo) send({ type: 'context_usage' });
  }, [rowsToo]);
  const panel = contextPanel(rowsToo ? s.contextUsage : null, s.context, s.contextWindow);
  if (!panel) return null;
  return (
    <Menu trigger={trigger} onClose={onClose} className="ctx-panel">
      <div className="ctx-head">
        <span>Context</span>
        <span>{panel.used}</span>
        <span className="ctx-amount">{panel.amount}</span>
      </div>
      <div className="ctx-bar">
        {panel.rows.length ? (
          panel.rows
            .filter((r) => r.kind !== 'free')
            .map((r) => (
              <span key={r.name} className={r.kind} style={cssVars({ '--w': `${r.part * 100}%`, '--tone': tone(r) })} />
            ))
        ) : (
          <span style={cssVars({ '--w': `${panel.fill * 100}%` })} />
        )}
      </div>
      {rowsToo && !s.contextUsage && <div className="ctx-wait">Reading the breakdown…</div>}
      {panel.rows.map((r) => (
        <div key={r.name} className={r.gap ? 'ctx-row gap' : 'ctx-row'}>
          <i style={cssVars({ '--tone': tone(r) })} />
          <span>{r.name}</span>
          <span>{r.tokens}</span>
          <span>{r.share}</span>
        </div>
      ))}
      <MenuItem
        icon="fold"
        disabled={s.running || s.compacting}
        onClick={() => {
          onClose();
          compact();
        }}
      >
        {s.compacting ? 'Compacting…' : s.running ? 'Compacts when this turn ends' : 'Compact now'}
      </MenuItem>
    </Menu>
  );
}
