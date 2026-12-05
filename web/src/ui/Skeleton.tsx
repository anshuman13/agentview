import { Spinner } from './Data';

export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="skeleton-list" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" style={{ animationDelay: `${i * 80}ms` }} />)}
    </div>
  );
}

export function Loading({ text = 'Loading…' }: { text?: string }) {
  return (
    <div className="ui-loading" role="status" aria-busy="true">
      <Spinner />
      <span>{text}</span>
    </div>
  );
}

// The design language's loading state: a 2px bar along the top of the panel it sits in (the panel needs
// position: relative). It shows after 150ms, so quick loads never flash it.
export function LoadingBar({ label = 'Loading' }: { label?: string }) {
  return <div className="ui-loadbar" role="progressbar" aria-label={label}><span /></div>;
}
