export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="skeleton-list" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" style={{ animationDelay: `${i * 80}ms` }} />
      ))}
    </div>
  );
}

// A pane still loading: the 2px LoadingBar along its top, never a centred spinner.
export function Loading({ text = 'Loading' }: { text?: string }) {
  return (
    <div className="ui-loading" aria-busy="true">
      <LoadingBar label={text} />
    </div>
  );
}

// The design language's loading state: a 2px bar along the top of the panel it sits in (the panel needs
// position: relative). It shows after 150ms, so quick loads never flash it.
export function LoadingBar({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="ui-loadbar" role="progressbar" aria-label={label}>
      <span />
    </div>
  );
}
