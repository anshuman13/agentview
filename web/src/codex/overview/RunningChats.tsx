import { useMemo } from 'react';
import { send, useStore } from '../../app/store';
import { countChat } from '../../app/shell/statusbar/counts';
import { AGENT_GROUPS, agentGroup } from '../../../../shared/workspace/counts';
import { chatLine } from '../../sessions/pickers/folders';
import { ListRow, RowList, SectionHeader } from '../../ui';
import { showChat } from '../../ui/util';

// Live chats in Duet's groups: Needs input, Working and Ready for review, each row led by its colored status word.
export function RunningChats() {
  const live = useStore((s) => s.live);
  const seen = useStore((s) => s.seen);
  const viewing = useStore((s) => s.session.id);
  const groups = useMemo(() => {
    const rows = live.flatMap((c) => {
      const g = c.id === viewing ? null : agentGroup(countChat(c, seen));
      return g ? [{ c, g }] : [];
    });
    return AGENT_GROUPS.map(([key, label]) => ({
      key,
      label,
      rows: rows.filter((r) => r.g === key).map((r) => r.c),
    })).filter((g) => g.rows.length);
  }, [live, seen, viewing]);
  return (
    <>
      {groups.map((g) => (
        <section key={g.key}>
          <SectionHeader label={g.label} count={g.rows.length} />
          <RowList label={g.label} className="ov-chats">
            {g.rows.map((c) => (
              <ListRow
                key={c.id}
                size="nav"
                label={c.title}
                description={
                  <>
                    <span className={`ov-word ${g.key}`}>{g.label}</span>
                    {[g.key === 'input' ? 'Waiting for you' : chatLine(c, null).text, c.cwd.split('/').pop()]
                      .filter((t) => t && t !== g.label)
                      .map((t) => ` · ${t}`)}
                  </>
                }
                onClick={() => {
                  send({ type: 'view', id: c.id });
                  showChat();
                }}
              />
            ))}
          </RowList>
        </section>
      ))}
    </>
  );
}
