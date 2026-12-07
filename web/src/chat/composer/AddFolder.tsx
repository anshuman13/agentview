import { send, useStore } from '../../app/store';
import { Button, Tooltip } from '../../ui';
import { Icon } from '../../ui/Icon';

const baseName = (p: string) => p.split('/').filter(Boolean).pop() ?? p;

export function FolderChips() {
  const dirs = useStore((s) => s.session.dirs) ?? [];
  const running = useStore((s) => s.session.running);
  return dirs.map((d) => (
    <Tooltip key={d} text={`${d}\nAlso open to the agent. Click to remove`}>
      <Button
        variant="ghost"
        small
        className="cp-dir"
        disabled={running}
        onClick={() => send({ type: 'set_dirs', dirs: dirs.filter((x) => x !== d) })}
      >
        <Icon name="folder" small />
        <span>{baseName(d)}</span>
        <Icon name="close" small />
      </Button>
    </Tooltip>
  ));
}
