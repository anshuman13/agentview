import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { TooltipView } from '@codemirror/view';
import type { GitBlame } from '../../../../shared/protocol';
import { setUi } from '../../app/store';
import { Avatar, Button, toast } from '../../ui';
import { copyText } from '../../ui/util';
import { age, CoAuthors, Linked } from '../graph/GraphRow';
import { githubFile } from '../graph/github';
import { isMe, origLine, UNCOMMITTED } from './blameLogic';
import { type LineRange, openCommit, showHistory } from './blameStore';

type CardProps = { hash: string; blame: GitBlame; line: number; lines: LineRange; onDone: () => void };

// The hover card of a blamed line: who, when, the full message and sha, with Open Changes (the commit's diff of this file, under its name then), Open commit, Copy SHA, Open Line on GitHub, Line history and, when the commit changed the lines, Blame Prior to This Change (the file at the commit's parent, with its blame).
function BlameHover({ hash, blame, line, lines, onDone }: CardProps) {
  const c = blame.commits[hash];
  const history = (
    <Button
      small
      icon="history"
      onClick={() => {
        showHistory(lines);
        onDone();
      }}
    >
      Line history
    </Button>
  );
  if (hash === UNCOMMITTED || !c)
    return (
      <div className="blame-card">
        <div className="blame-card-who">Not committed yet</div>
        <div className="blame-card-actions">{history}</div>
      </div>
    );
  const github = githubFile(blame.origin, hash, c.path, origLine(blame, hash, line));
  const copy = () =>
    copyText(hash).then(
      () => toast('Copied'),
      () => toast('Could not copy'),
    );
  return (
    <div className="blame-card">
      <div className="blame-card-who">
        <Avatar name={c.author} size="sm" />
        <span className="blame-card-author">{isMe(c, blame.me) ? `${c.author} (you)` : c.author}</span>
        <span className="blame-card-date">
          {age(c.at)} ago · {new Date(c.at).toLocaleString()}
        </span>
      </div>
      <CoAuthors people={c.coAuthors} />
      <div className="blame-card-message">
        <Linked text={c.message || c.subject} origin={blame.origin} />
      </div>
      <div className="blame-card-actions">
        <code className="blame-card-sha">{hash.slice(0, 7)}</code>
        <Button
          small
          icon="git-commit"
          onClick={() => {
            openCommit(hash);
            onDone();
          }}
        >
          Open commit
        </Button>
        <Button
          small
          icon="diff"
          onClick={() => {
            setUi({
              openFile: c.path,
              openRev: { hash, path: c.path, base: c.base ?? null, from: c.from, log: lines.path },
              follow: false,
            });
            onDone();
          }}
        >
          Open Changes
        </Button>
        {c.base && (
          <Button
            small
            icon="history"
            onClick={() => {
              const path = c.from ?? c.path;
              setUi({
                openFile: path,
                openRev: { hash: c.base as string, path, base: null, view: 'file' },
                follow: false,
              });
              onDone();
            }}
          >
            Blame Prior to This Change
          </Button>
        )}
        <Button small icon="copy" onClick={copy}>
          Copy SHA
        </Button>
        {github && (
          <Button small icon="github" onClick={() => window.open(github, '_blank', 'noreferrer')}>
            Open Line on GitHub
          </Button>
        )}
        {history}
      </div>
    </div>
  );
}

// The card as a CodeMirror tooltip; the pointer entering it keeps it open, leaving it hides it.
export function cardView(props: CardProps, hold: (on: boolean) => void): TooltipView {
  const dom = document.createElement('div');
  dom.className = 'blame-card-host';
  dom.addEventListener('mouseenter', () => hold(true));
  dom.addEventListener('mouseleave', () => hold(false));
  const root = createRoot(dom);
  return {
    dom,
    mount: () => flushSync(() => root.render(<BlameHover {...props} />)),
    destroy: () => setTimeout(() => root.unmount()),
  };
}
