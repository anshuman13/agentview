import { Icon } from '../../ui/Icon';
import { Button, Tooltip } from '../../ui';
import { safeHref } from '../../ui/util';
import type { Source } from '../data/wiki/wiki';
import { SOURCE_ICON } from './shared';

export const KIND: Record<Source['kind'], string> = {
  slack: 'Slack',
  linear: 'Linear',
  pr: 'PR',
  doc: 'Doc',
  meeting: 'Meeting',
  chat: 'Chat',
};

export function SourceChip({ s }: { s: Source }) {
  const href = safeHref(s.url);
  const name = KIND[s.kind];
  const label = `${name}: ${s.label}`;
  if (href)
    return (
      <Button small icon={SOURCE_ICON[s.kind]} href={href} target="_blank" title={s.label} aria-label={label}>
        {name}
      </Button>
    );
  return (
    <Tooltip text={s.label}>
      <span className="chip" aria-label={label}>
        <Icon name={SOURCE_ICON[s.kind]} small /> {name}
      </span>
    </Tooltip>
  );
}
