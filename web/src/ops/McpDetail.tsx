import { useEffect } from 'react';
import { useStore } from '../app/store';
import { providerLabel } from '../../../shared/workspace/providers';
import { useCan } from '../chat/useCan';
import { Button } from '../ui';
import { shortName, type Group, type Row, type Usage } from './mcpHelpers';
import { mcpDetailState } from './mcpLogic';
import { DetailHead, DetailInfo, DetailTools, DetailUsage } from './McpDetailSections';

export function Detail({
  row,
  usage,
  group,
  onGroup,
  hidden,
  onHide,
  onClose,
  onToggle,
}: {
  row: Row;
  usage?: Usage;
  group: Group;
  onGroup: (g: Group) => void;
  hidden: boolean;
  onHide: () => void;
  onClose: () => void;
  onToggle: (id: string, enabled: boolean) => void;
}) {
  const label = providerLabel(useStore((s) => s.session.provider));
  const canEdit = useCan('mcpEdit');
  const connectors = useCan('connectors');
  const st = mcpDetailState(row, { edit: canEdit, connectors });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        e.key !== 'Escape' ||
        e.defaultPrevented ||
        t?.closest('input, textarea, select, [contenteditable]') ||
        document.querySelector('[role=dialog], [role=menu]')
      )
        return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <section className="mcp-detail" aria-label={shortName(row.name)}>
      <Button variant="ghost" small icon="arrow-left" className="mcp-back" onClick={onClose}>
        MCP servers
      </Button>
      <DetailHead
        row={row}
        st={st}
        label={label}
        canEdit={canEdit}
        group={group}
        onGroup={onGroup}
        hidden={hidden}
        onHide={onHide}
        onToggle={onToggle}
      />
      <DetailInfo row={row} st={st} canEdit={canEdit} group={group} onGroup={onGroup} />
      {usage && <DetailUsage usage={usage} />}
      <DetailTools row={row} st={st} label={label} />
    </section>
  );
}
