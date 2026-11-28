import type { CSSProperties } from 'react';
import { Icon } from '../ui/Icon';
import { nameHueVar } from '../../../shared/nameHue';
import { IconButton } from '../ui/Button';
import { ago, pressable } from '../ui/util';
import { providerMark } from '../../../shared/providers';
import type { Worktree } from '../../../shared/protocol';
import { isDefault, type ChatSession, type Folder } from './folders';

type Props = {
  d: Folder;
  active: boolean;
  here: boolean;
  open: boolean;
  icon: string;
  creating: boolean;
  toggle: () => void;
  newTree: () => void;
  start: () => void;
};

export function RepoRow({ d, active, here, open, icon, creating, toggle, newTree, start }: Props) {
  const kids = d.chats.length > 0 || d.trees.length > 0;
  const branch = d.repo && !isDefault(d.repo.branch) ? d.repo.branch : '';
  const dirty = d.repo?.dirty ?? 0;
  return (
    <div className={`row project repo-row ${active ? '' : 'dim'} ${branch ? 'two' : ''} ${here ? 'here' : ''}`} title={dirty ? `${d.cwd}\n${dirty} uncommitted` : d.cwd} style={{ '--h': nameHueVar(d.name) } as CSSProperties} {...pressable(() => kids && toggle())}>
      <span className="twistie">{kids && <Icon name={open ? 'chevron-down' : 'chevron-right'} small />}</span>
      <Icon name={icon} small />
      <span className="label">
        <span className="name">{d.name}</span>
        {branch && <span className="chip sm branch-chip" title={branch}>{branch}</span>}
      </span>
      <span className="acts">
        {d.repo?.paseo && (
          <IconButton icon="git-branch-create" small label="New worktree" disabled={creating} onClick={(e) => { e.stopPropagation(); newTree(); }} />
        )}
        <IconButton icon="add" small label={`New chat in ${d.name}`} onClick={(e) => { e.stopPropagation(); start(); }} />
      </span>
    </div>
  );
}

export function WorktreeRow({ w, removing, start, remove }: { w: Worktree; removing: boolean; start: () => void; remove: () => void }) {
  return (
    <div
      className={`row session worktree ${removing ? 'removing' : ''}`}
      title={`${w.name}\n${w.cwd}${w.dirty ? `\n${w.dirty} uncommitted` : ''}${w.merged ? `\nPR #${w.merged} merged` : ''}${w.removable ? '' : '\nOpen, or used in the last 12 hours with no merged PR, so it cannot be removed yet'}`}
    >
      <Icon name="git-branch" small />
      <span className="name">{removing ? 'Removing… ' : ''}{w.name.split('/').pop()}</span>
      {w.dirty > 0 && <span className="dirty" title={`${w.dirty} uncommitted`}>M</span>}
      {w.merged && <span className="merged" title={`PR #${w.merged} merged`}>Merged</span>}
      <span className="when">{ago(w.lastActive)}</span>
      {removing ? (
        <span className="busy"><Icon name="loading" small spin /></span>
      ) : (
        <span className="acts">
          <IconButton icon="add" small label="New chat in this worktree" onClick={start} />
          {w.removable && (
            <IconButton icon="trash" small label="Remove worktree" title="Remove worktree, keep the branch" onClick={remove} />
          )}
        </span>
      )}
    </div>
  );
}

export function SessionRow({ s, selected, opening, open, remove }: { s: ChatSession; selected: boolean; opening: boolean; open: () => void; remove: () => void }) {
  return (
    <div className={`row session ${selected ? 'selected' : ''}`} title={`${s.title}\n${s.cwd}${s.gitBranch ? `\n${s.gitBranch}` : ''}`} onClick={open}>
      <span className="name">{opening ? 'Opening… ' : ''}{s.title}</span>
      <span className="when">{s.subs && `${s.subs} · `}{providerMark(s.provider) && `${providerMark(s.provider)} · `}{ago(s.lastModified)}</span>
      <span className="acts">
        <IconButton icon="trash" small label="Delete chat" onClick={(e) => { e.stopPropagation(); remove(); }} />
      </span>
    </div>
  );
}
