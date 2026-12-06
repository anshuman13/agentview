import { useEffect, useId, useState } from 'react';
import { setUi } from '../../app/store';
import {
  COLUMNS,
  COLUMN_LABEL,
  formatTokens,
  parseTokens,
  repoName,
  tokenTotal,
  type CardInfo,
  type Column,
} from '../../../../shared/board/board';
import { fetchRepos, fetchSpecs } from './boardApi';
import { Button, Dialog, FormRow, Select, TextField } from '../../ui';
import type { Card, CardPatch } from './boardData';
import { CardChats } from '../../app/boardChats';

const PRIORITIES = ['None', 'Low', 'Medium', 'High'];

// The specs in a repo, for the picker; the card's own spec stays listed when the repo no longer has it.
function useSpecs(repo: string, own: string | null) {
  const [specs, setSpecs] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    setSpecs([]);
    if (repo)
      fetchSpecs(repo)
        .then((s) => live && setSpecs(s))
        .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [repo]);
  return own && !specs.includes(own) ? [own, ...specs] : specs;
}

function useRepos() {
  const [repos, setRepos] = useState<{ value: string; label: string }[]>([]);
  useEffect(() => {
    let live = true;
    fetchRepos()
      .then((r) => live && setRepos(r))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return repos;
}

const used = (info?: CardInfo) => {
  if (!info) return 'Not known yet';
  const t = info.tokens;
  const total = tokenTotal(t);
  if (!total) return 'None yet';
  return `${formatTokens(total)}: ${formatTokens(t.input)} in, ${formatTokens(t.output)} out, ${formatTokens(t.cacheWrite)} cache write, ${formatTokens(t.cacheRead)} cache read`;
};

// The card sheet: every field of a card in FormRows, saved with the one primary button.
export function CardSheet({
  card,
  info,
  onSave,
  onClose,
}: {
  card: Card;
  info?: CardInfo;
  onSave: (patch: CardPatch) => void;
  onClose: () => void;
}) {
  const known = useRepos();
  const [title, setTitle] = useState(card.title);
  const [board, setBoard] = useState<Column>(card.column);
  const [repo, setRepo] = useState(card.repo ?? '');
  const [spec, setSpec] = useState(card.spec ?? '');
  const [est, setEst] = useState(card.est ? formatTokens(card.est) : '');
  const [priority, setPriority] = useState(String(card.priority ?? 0));
  const [tags, setTags] = useState(card.row.tags ?? '');
  const [notes, setNotes] = useState(card.row.text ?? '');
  const [chats, setChats] = useState(card.chats);
  const specs = useSpecs(repo, repo === card.repo ? card.spec : null);
  const listId = useId();
  const estimate = parseTokens(est);
  const repos = [...known];
  if (card.repo && !repos.some((r) => r.value === card.repo))
    repos.unshift({ value: card.repo, label: repoName(card.repo) });
  const save = (done: () => void) => {
    if (estimate === undefined || !title.trim()) return;
    onSave({
      title: title.trim(),
      board,
      repo: repo || null,
      spec: repo && spec ? spec : null,
      est_tokens: estimate,
      priority: Number(priority) || null,
      tags: tags.trim().replace(/#/g, '') || null,
      text: notes.trim() || null,
      chats: chats.join(' ') || null,
    });
    done();
  };
  return (
    <Dialog
      size="md"
      title="Card"
      onClose={onClose}
      className="bd-sheet"
      actions={(done) => (
        <>
          <Button onClick={done}>Cancel</Button>
          <Button variant="primary" disabled={estimate === undefined || !title.trim()} onClick={() => save(done)}>
            Save
          </Button>
        </>
      )}
    >
      <TextField
        label="Title"
        value={title}
        maxLength={200}
        autoFocus
        error={title.trim() ? undefined : 'A card needs a title'}
        onChange={(e) => setTitle(e.target.value)}
      />
      <FormRow label="Column">
        <Select
          aria-label="Column"
          value={board}
          options={COLUMNS.map((c) => ({ value: c, label: COLUMN_LABEL[c] }))}
          onChange={(e) => setBoard(e.target.value as Column)}
        />
      </FormRow>
      <FormRow label="Repo">
        <Select
          aria-label="Repo"
          value={repo}
          options={[{ value: '', label: 'No repo' }, ...repos]}
          onChange={(e) => {
            setRepo(e.target.value);
            setSpec('');
          }}
        />
      </FormRow>
      <FormRow label="Spec" hint={repo ? 'Pick one or paste its path' : 'Pick a repo first'}>
        <TextField
          aria-label="Spec"
          value={spec}
          disabled={!repo}
          list={listId}
          placeholder=".agentview/specs/name.md"
          onChange={(e) => setSpec(e.target.value)}
        />
        <datalist id={listId}>
          {specs.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        {card.repo && card.spec && (
          <Button
            small
            icon="go-to-file"
            onClick={() => {
              setUi({ openFile: `${card.repo}/${card.spec}`, follow: false });
              onClose();
            }}
          >
            Open spec
          </Button>
        )}
      </FormRow>
      <FormRow label="Priority">
        <Select
          aria-label="Priority"
          value={priority}
          options={PRIORITIES.map((p, i) => ({ value: String(i), label: p }))}
          onChange={(e) => setPriority(e.target.value)}
        />
      </FormRow>
      <FormRow label="Estimate" hint="Tokens, such as 400k or 2M">
        <TextField
          aria-label="Estimate"
          value={est}
          placeholder="400k"
          error={estimate === undefined ? 'Write a number, such as 400k or 2M' : undefined}
          onChange={(e) => setEst(e.target.value)}
        />
      </FormRow>
      <FormRow label="Used" hint={used(info)} />
      <CardChats repo={repo} chats={chats} setChats={setChats} onOpen={onClose} />
      <FormRow label="Tags">
        <TextField aria-label="Tags" value={tags} placeholder="ui sync" onChange={(e) => setTags(e.target.value)} />
      </FormRow>
      <TextField label="Notes" multiline rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
    </Dialog>
  );
}
