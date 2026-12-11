import { IconButton, ListRow } from '../../../ui';
import { openSpan, tsReferences } from './tsClient';

// Shift+F12's list under the editor: one row per reference with its line text; a click opens it.
export function References() {
  const refs = tsReferences.use();
  if (!refs) return null;
  const close = () => {
    tsReferences.set(null);
    refs.view.focus();
  };
  const files = new Set(refs.spans.map((s) => s.path)).size;
  return (
    <section className="cd-refs" aria-label="References">
      <div className="cd-refs-bar">
        <span className="small" role="status">
          {refs.spans.length
            ? `${refs.spans.length} references to '${refs.name}' in ${files} ${files === 1 ? 'file' : 'files'}`
            : `No references to '${refs.name}'`}
        </span>
        <IconButton icon="close" label="Close References" toolbar onClick={close} />
      </div>
      <div className="cd-refs-list" role="list">
        {refs.spans.map((s) => (
          <ListRow
            key={`${s.path}:${s.line}:${s.col}`}
            size="nav"
            role="listitem"
            expanded={null}
            label={<span className="cd-refs-text">{s.text}</span>}
            description={`${s.path}:${s.line}`}
            onClick={() => openSpan(refs.view, s, true)}
            onKeyDown={(e) => e.key === 'Escape' && close()}
            tabIndex={0}
          />
        ))}
      </div>
    </section>
  );
}
