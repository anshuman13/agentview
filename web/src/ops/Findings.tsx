import { useEffect, useRef, useState } from 'react';
import { notice, send, setFindings, setUi, useStore } from '../app/store';
import { Icon } from '../ui/Icon';
import { Button, IconButton, EmptyState, ListRow, Menu, MenuItem, SectionHeader, Tooltip } from '../ui';
import { since } from '../sessions/pickers/folders';
import type { Finding } from '../../../shared/protocol';
import { findingFixPrompt, findingsFixPrompt } from '../../../shared/build/reviewPrompt';
import '../styles/features/github.css';

import { dismissFinding, fetchFindings } from './opsApi';

// Review Claude's code review findings for a pull request number or "local" for the working tree.
export const REVIEW_LOCAL = '/code-review';

const findingKey = (f: Finding) => `${f.file}:${f.line}:${f.summary.slice(0, 60)}`;

function FindingRow({ f, open, fix, dismiss }: { f: Finding; open: () => void; fix: () => void; dismiss: () => void }) {
  const [menu, setMenu] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <ListRow
      size="nav"
      onClick={open}
      tabIndex={0}
      icon={<Icon name={f.verdict === 'CONFIRMED' ? 'error' : 'warning'} small />}
      label={
        <Tooltip text={f.failure ?? f.summary}>
          <span>{f.summary}</span>
        </Tooltip>
      }
      description={`${f.file}:${f.line}`}
      trailing={
        <>
          <Button
            small
            onClick={(e) => {
              e.stopPropagation();
              fix();
            }}
          >
            Fix
          </Button>
          <span className="as-wrap-more">
            <IconButton
              ref={btn}
              icon="kebab-horizontal"
              label="More"
              aria-haspopup="menu"
              aria-expanded={menu}
              onClick={(e) => {
                e.stopPropagation();
                setMenu(!menu);
              }}
            />
            {menu && (
              <Menu trigger={btn} onClose={() => setMenu(false)}>
                <MenuItem
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenu(false);
                    dismiss();
                  }}
                >
                  Dismiss
                </MenuItem>
              </Menu>
            )}
          </span>
        </>
      }
    />
  );
}

// What a code or spec review reported, most severe first; a row opens the file on its line.
export function Findings({ target }: { target: string }) {
  const review = useStore((s) => s.findings[target]);
  const cwd = useStore((s) => s.session.cwd);
  // A chat in another repo clears the findings, so fetch that repo's.
  // biome-ignore lint/correctness/useExhaustiveDependencies: cwd is the trigger: another repo fetches its findings
  useEffect(() => {
    let live = true;
    fetchFindings(target).then(
      (r) => live && setFindings(r),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [target, cwd]);
  if (!review) return null;
  const open = (f: Finding) => setUi({ openFile: f.file, openLine: f.line, follow: false });
  const fix = (f: Finding) => send({ type: 'prompt', text: findingFixPrompt(f) });
  const showFixAll = review.findings.length > 1;
  const dismiss = (f: Finding) =>
    dismissFinding(target, findingKey(f)).then(setFindings, () => notice('Could not dismiss the finding'));
  return (
    <>
      <SectionHeader
        label="Findings"
        count={review.findings.length}
        meta={
          review.at > 0 || showFixAll ? (
            <>
              {review.at > 0 && <span className="muted small">Reviewed {since(review.at)}</span>}
              {showFixAll && (
                <Button
                  variant="ghost"
                  small
                  onClick={() => send({ type: 'prompt', text: findingsFixPrompt(review.findings) })}
                >
                  Fix all
                </Button>
              )}
            </>
          ) : undefined
        }
      />
      {review.findings.length === 0 ? (
        <EmptyState look="line" size="sm" title="No findings" />
      ) : (
        <div className="as-group gh-group">
          {review.findings.map((f) => (
            <FindingRow key={findingKey(f)} f={f} open={() => open(f)} fix={() => fix(f)} dismiss={() => dismiss(f)} />
          ))}
        </div>
      )}
    </>
  );
}
