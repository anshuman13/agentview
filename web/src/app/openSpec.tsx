import { Button } from '../ui';
import { setUi } from './store';

export const specPath = (spec: string, cwd: string) =>
  spec.startsWith('/') ? spec : `${cwd.replace(/\/$/, '')}/${spec}`;

export const openSpec = (path: string) => setUi({ openFile: path, follow: false });

export function SpecButton({ path, inRow }: { path: string; inRow?: boolean }) {
  return (
    <Button
      variant="ghost"
      small
      icon="go-to-file"
      tabIndex={inRow ? -1 : undefined}
      onClick={(e) => {
        e.stopPropagation();
        openSpec(path);
      }}
    >
      Open spec
    </Button>
  );
}
