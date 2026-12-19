import { Button } from '../ui';
import { setUi } from './store';

// A run names its spec relative to its folder; the build bar and card already get the full path.
export const specPath = (spec: string, cwd: string) =>
  spec.startsWith('/') ? spec : `${cwd.replace(/\/$/, '')}/${spec}`;

// Open spec on the build bar, the build card and the build head: the spec in the editor, without following the chat.
export const openSpec = (path: string) => setUi({ openFile: path, follow: false });

// Open spec beside a build; in a row it leaves the row's own click and focus to open the build chat.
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
