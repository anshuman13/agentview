import { Spans, useCodeLines } from '../../ui/code/codeHighlight';
import { reviewChange } from '../chatActions';
import { Button } from '../../ui';
import { Icon } from '../../ui/Icon';
import { plural } from '../../ui/util';
import type { ChatEvent, ReviewFile, ReviewHunk } from '../../../../shared/protocol';

type ReviewEvent = Extract<ChatEvent, { kind: 'review' }>;

const STATE = { kept: 'Kept', undone: 'Undone' };

function Hunk({ id, file, k, h }: { id: string; file: string; k: number; h: ReviewHunk }) {
  const del = useCodeLines(file, h.del.join('\n'));
  const add = useCodeLines(file, h.add.join('\n'));
  return (
    <div className="rv-hunk">
      <pre className="pd-diff">
        <div className="pd-cut">Line {h.line}</div>
        {h.del.map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: hunk lines are fixed text with no state
          <div key={`d${i}`} className="del">
            - {del?.[i] ? <Spans line={del[i]} /> : l}
          </div>
        ))}
        {h.add.map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: hunk lines are fixed text with no state
          <div key={`a${i}`} className="add">
            + {add?.[i] ? <Spans line={add[i]} /> : l}
          </div>
        ))}
      </pre>
      <div className="pd-actions">
        {h.state ? (
          <span className="pd-hint">{STATE[h.state]}</span>
        ) : (
          <>
            <Button small variant="primary" onClick={() => reviewChange(id, 'keep', file, k)}>
              Keep
            </Button>
            <Button small onClick={() => reviewChange(id, 'undo', file, k)}>
              Undo
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function FileReview({ id, f }: { id: string; f: ReviewFile }) {
  const label = f.created
    ? 'New file'
    : f.large
      ? 'Too large to show, see Changes'
      : f.binary
        ? 'Binary file'
        : undefined;
  const undecided = f.hunks.length ? f.hunks.some((h) => !h.state) : !f.state;
  return (
    <div className="rv-file">
      <div className="pd-head">
        <Icon name="file" small />
        <span className="pd-path">{f.path}</span>
        {label && <span className="pd-hint">{label}</span>}
        <span className="pd-count">
          {undecided ? (
            <>
              <Button small variant="primary" onClick={() => reviewChange(id, 'keep', f.path)}>
                Keep file
              </Button>
              {!f.binary && (
                <Button small onClick={() => reviewChange(id, 'undo', f.path)}>
                  Undo file
                </Button>
              )}
            </>
          ) : (
            f.state && STATE[f.state]
          )}
        </span>
      </div>
      {f.hunks.map((h, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the index is the hunk's id on the server; kept and undone hunks stay in the list
        <Hunk key={k} id={id} file={f.path} k={k} h={h} />
      ))}
    </div>
  );
}

export function ReviewCard({ ev }: { ev: ReviewEvent }) {
  const count = ev.files.reduce((n, f) => n + (f.hunks.length || 1), 0);
  if (ev.result) {
    return (
      <section className="pd review-card">
        <div className="pd-head">
          <Icon name="check" small />
          <span className="pd-title">Reviewed {plural(count, 'change')}</span>
          <span className="pd-count">{ev.result}</span>
        </div>
      </section>
    );
  }
  return (
    <section className="pd review-card">
      <div className="pd-head">
        <Icon name="diff" small />
        <span className="pd-title">Review {plural(count, 'change')}</span>
      </div>
      <div className="pd-actions">
        <Button small variant="primary" onClick={() => reviewChange(ev.id, 'keep')}>
          Keep all
        </Button>
      </div>
      {ev.files.map((f) => (
        <FileReview key={f.path} id={ev.id} f={f} />
      ))}
    </section>
  );
}
