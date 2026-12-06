import { useState } from 'react';
import type { ItemRow } from '../data/sync';
import { atTime } from '../data/tasks/engine';
import { ideaTitle, pickIdeas } from '../../../../shared/tasks/ideas';
import { shownTitle } from '../../../../shared/util';
import { Icon } from '../../ui/Icon';
import { MenuItem, SectionHeader } from '../../ui';
import { save, storedStrings } from '../../ui/util';
import { when } from '../tasks/week/time';
import { CardRow } from './CardRow';

const HIDDEN = 'codex:ideas:hidden';

export const ideasShown = (s: { overdue: ItemRow[]; today: ItemRow[] }) =>
  !s.overdue.length && !s.today.some((r) => atTime(r.at) != null);

// Muse's Ideas: up to three open tasks an agent could take on, each as "I can help: …"; Start asks Codex about it, Not now hides it.
export function IdeasBlock({ tasks, now, onAsk }: { tasks: ItemRow[]; now: number; onAsk: (r: ItemRow) => void }) {
  const [hidden, setHidden] = useState(() => storedStrings(HIDDEN));
  const ideas = pickIdeas(
    tasks
      .filter((r) => r.status === 'open')
      .map((r) => ({ r, title: shownTitle(r), due: atTime(r.at), key: r.profile + r.id })),
    hidden,
  );
  if (!ideas.length) return null;
  const hide = (key: string) => {
    const next = [...hidden.slice(-49), key];
    save(HIDDEN, next);
    setHidden(next);
  };
  return (
    <section>
      <SectionHeader label="Ideas" />
      <div className="as-group">
        {ideas.map(({ r, title, due, key }) => (
          <CardRow
            key={key}
            leading={<Icon name="lightbulb" />}
            title={ideaTitle(title)}
            meta={
              due == null ? 'No due date' : due < now ? `Overdue · was due ${when(due, now)}` : `Due ${when(due, now)}`
            }
            onOpen={() => onAsk(r)}
            button={{
              label: 'Start',
              run: () => {
                onAsk(r);
              },
            }}
            menu={
              <MenuItem icon="close" onClick={() => hide(key)}>
                Not now
              </MenuItem>
            }
          />
        ))}
      </div>
    </section>
  );
}
