import { useEffect, useState } from 'react';
import { appendRule } from '../../../../shared/build/steering';
import { setUi, useStore } from '../../app/store';
import {
  Badge,
  Confirm,
  type ConfirmRequest,
  Dialog,
  Button,
  EmptyState,
  LABEL_ON,
  ListRow,
  MenuItem,
  sectionCount,
  SectionHeader,
  Skeleton,
  TextField,
  toast,
} from '../../ui';
import { Icon } from '../../ui/Icon';
import { command } from '../../ui/util';
import { setView } from '../../hub/view';
import { useAssistantTable } from '../../hub/data';
import { MEMORY } from '../../hub/wiki/shared';
import { useClaimEdits } from '../../hub/wiki/useClaimEdits';
import type { Fact } from '../../hub/wiki/data/wiki';
import { since } from '../../sessions/pickers/folders';
import { profileOfPath } from '../../../../shared/workspace/workspace';
import { loadErrorText } from '../../../../shared/chat/loadError';
import {
  PREFERENCE_CHARS,
  PREFERENCES,
  givenPreferences,
  leftOutPreferences,
} from '../../../../shared/workspace/preferences';
import { Markdown } from '../Chat';
import { addRepoRule, fetchMemory, saveMemory } from '../chatApi';
import { forgetMemory } from '../chatActions';
import { isMemoryIndex } from '../transcript/rows/workFold';
import type { MemoryFile } from '../../../../shared/protocol';
import { markLine, memoryMark, type MemoryMark } from './memoryLogic';

const markBadge = (m: MemoryMark | null) => (m ? <Badge status={LABEL_ON[m.mark]} label={m.mark} /> : null);

// Where a memory file comes from; android MemoryUi.kt memoryWhere says the same.
export function memoryWhere(f: Pick<MemoryFile, 'path'>, cwd: string) {
  if (f.path.slice(0, f.path.lastIndexOf('/')) === cwd) return 'Repo instructions';
  const account =
    f.path
      .split('/')
      .filter((p) => p.startsWith('.claude') || p === '.codex')
      .pop() ?? '';
  return f.path.includes('/memory/') ? `Memory · ${account}` : `Global instructions · ${account}`;
}

// Rules go to the first instruction file, the repo's, as a path in the folder; android MemoryUi.kt ruleFile says the same.
export const ruleFile = (cwd: string, files?: string[]) =>
  files?.[0]?.startsWith(`${cwd}/`) ? files[0].slice(cwd.length + 1) : 'CLAUDE.md';

// Enter appends a bullet to the repo instruction file; Undo removes it again.
function AddRule({ file, onSaved }: { file: string; onSaved: () => void }) {
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [back, setBack] = useState<(() => Promise<void>) | null>(null);
  const add = async () => {
    if (appendRule('', text) === null) return;
    try {
      const remove = await addRepoRule(file, text);
      setBack(() => remove);
      setText('');
      setNote('Rule added');
      onSaved();
    } catch {
      setNote('Could not save the rule. Your text is still here');
      setBack(null);
    }
  };
  const undo = async () => {
    try {
      await back?.();
      setNote('Rule removed');
      onSaved();
    } catch {
      setNote('Could not undo the rule');
    }
    setBack(null);
  };
  return (
    <>
      <div className="ui-fields">
        <TextField
          bare
          value={text}
          placeholder="Add a rule"
          aria-label="Add a rule"
          enterKeyHint="done"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void add()}
        />
      </div>
      {note && (
        <div className="muted" role="status">
          {note}
          {back && (
            <Button small variant="ghost" onClick={() => void undo()}>
              Undo
            </Button>
          )}
        </div>
      )}
    </>
  );
}

// A memory file's body as a field with Save and Cancel; a save can be undone while the file stays open. Forget is beside Edit on every file but MEMORY.md.
function MemoryEdit({
  file,
  draft,
  setDraft,
  onSaved,
  onForget,
}: {
  file: MemoryFile;
  draft: string | null;
  setDraft: (draft: string | null) => void;
  onSaved: (text: string) => void;
  onForget: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const busy = (run: () => Promise<void>) => {
    setSaving(true);
    void run().finally(() => setSaving(false));
  };
  const save = async (text: string, undo = false) => {
    setSaving(true);
    try {
      const previous = await saveMemory(file.path, text);
      toast(undo ? 'Memory restored' : 'Memory updated', { undo: undo ? undefined : () => void save(previous, true) });
      setDraft(null);
      onSaved(text);
    } catch {
      toast(undo ? 'Could not undo the memory update' : 'Could not save the memory. Your text is still here.');
    }
    setSaving(false);
  };
  return (
    <>
      {draft === null ? (
        <>
          <div className="gl-actions">
            <Button small variant="ghost" icon="edit" onClick={() => setDraft(file.text)}>
              Edit
            </Button>
            {!isMemoryIndex(file.path) && (
              <Button small variant="ghost" icon="trash" disabled={saving} onClick={() => busy(onForget)}>
                Forget
              </Button>
            )}
          </div>
          <div className="bd-doc">
            <Markdown text={file.text || 'Empty'} />
          </div>
        </>
      ) : (
        <>
          <div className="ui-fields">
            <TextField
              bare
              multiline
              rows={8}
              aria-label="Memory text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          </div>
          <div className="gl-actions">
            <Button small variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button small disabled={!draft.trim() || saving} onClick={() => void save(draft)}>
              Save
            </Button>
          </div>
        </>
      )}
    </>
  );
}

// What the agent is told and remembers in this folder, like Windsurf's memories panel. The repo instruction file and Claude's memory files can be changed.
// `initial` opens that file once the list has loaded.
export function MemoryPick({ cwd, initial, onClose }: { cwd: string; initial?: string; onClose: () => void }) {
  const [files, setFiles] = useState<MemoryFile[] | null>(null);
  const [open, setOpen] = useState<MemoryFile | null>(null);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<string | null>(null);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const [reloads, setReloads] = useState(0);
  const file = ruleFile(
    cwd,
    useStore((s) => s.session.instructionFiles),
  );
  const facts = useAssistantTable('facts');
  const now = Date.now();
  const markOf = (f: MemoryFile) => memoryMark(f, facts, profileOfPath(cwd), now);
  const reload = () => setReloads((n) => n + 1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reloads on request; files and initial are read from that render
  useEffect(() => {
    fetchMemory()
      .then((list) => {
        setFiles(list);
        setError('');
        if (reloads === 0 && initial) setOpen(list.find((f) => f.path === initial) ?? null);
      })
      .catch((err: Error) => {
        const text = loadErrorText(err.message);
        if (files?.length) toast(text);
        else setError(text);
      });
  }, [reloads]);
  if (open) {
    const edit = () => {
      setUi({ openFile: file, openEdit: true, follow: false });
      onClose();
    };
    const mark = markOf(open);
    const leave = async (gone: Promise<boolean>) => {
      if (!(await gone)) return;
      setOpen(null);
      reload();
    };
    const toList = () => {
      setOpen(null);
      setDraft(null);
    };
    const back = () => {
      if (ask) return;
      if (draft === null) toList();
      else
        setAsk({
          title: 'Discard the edit?',
          detail: `Your changes to ${open.name} are not saved.`,
          action: 'Discard',
          run: async () => toList(),
        });
    };
    return (
      <Dialog key="file" bare title={open.name} onClose={onClose}>
        <SectionHeader
          label={open.name}
          meta={
            <Button small variant="ghost" onClick={back}>
              Back
            </Button>
          }
        />
        <div className="bd-doc muted">
          <div>{memoryWhere(open, cwd)}</div>
          {mark && <div>{markLine(mark, open.at)}</div>}
        </div>
        {open.editable ? (
          <MemoryEdit
            file={open}
            draft={draft}
            setDraft={setDraft}
            onSaved={(text) => {
              setOpen({ ...open, text });
              reload();
            }}
            onForget={() => leave(forgetMemory(open, reload))}
          />
        ) : (
          <>
            {open.path === `${cwd}/${file}` && (
              <div className="gl-actions">
                <Button small variant="ghost" icon="edit" onClick={edit}>
                  Edit
                </Button>
              </div>
            )}
            <div className="bd-doc">
              <Markdown text={open.text || 'Empty'} />
            </div>
          </>
        )}
        {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
      </Dialog>
    );
  }
  const retry = () => {
    setError('');
    reload();
  };
  return (
    <Dialog key="list" bare title="Memory" onClose={onClose}>
      <SectionHeader label="Memory" />
      {files === null && !error && <Skeleton rows={3} />}
      {error && !files?.length && (
        <EmptyState
          size="sm"
          title="Could not load memory"
          hint={error}
          action={
            <Button small onClick={retry}>
              Retry
            </Button>
          }
        />
      )}
      {!error && files?.length === 0 && <EmptyState look="line" title={`No ${file} or memory files yet`} />}
      {files?.map((f) => (
        <ListRow
          size="nav"
          key={f.path}
          label={f.name}
          description={[f.description, memoryWhere(f, cwd)].filter(Boolean).join(' · ')}
          trailing={
            <>
              {markBadge(markOf(f))}
              {
                <>
                  {f.at ? since(f.at, now) : null}
                  <Icon name="chevron-right" small />
                </>
              }
            </>
          }
          onClick={() => setOpen(f)}
          tabIndex={0}
        />
      ))}
      {files && <AddRule file={file} onSaved={reload} />}
      <GivenClaims facts={facts} cwd={cwd} onClose={onClose} />
    </Dialog>
  );
}

// The wiki's Memory claims that new chats in this profile start with; a tap opens the claim on the Memory page, Retire drops it from the list.
export function GivenClaims({ facts, cwd, onClose }: { facts: Fact[]; cwd: string; onClose: () => void }) {
  const profile = profileOfPath(cwd);
  const given = givenPreferences(facts, profile);
  const left = leftOutPreferences(facts, profile);
  const openMemory = (anchor: string | null = null) => {
    setView({ list: 'wiki', open: MEMORY, anchor, person: null });
    command('assistant');
    onClose();
  };
  return (
    <>
      <SectionHeader label="From the wiki" count={sectionCount(given.length)} />
      <div className="gl-hint muted">New chats get these</div>
      {given.length ? (
        given.map((f) => <GivenClaim key={f.id} fact={f} open={() => openMemory(f.id)} />)
      ) : (
        <EmptyState look="line" title="Nothing from the wiki yet" />
      )}
      {left > 0 && (
        <div className="gl-hint muted">
          {`${left} more not given: new chats get the ${PREFERENCES} newest, up to ${PREFERENCE_CHARS} characters`}
          <Button small variant="ghost" onClick={() => openMemory()}>
            Open Memory
          </Button>
        </div>
      )}
    </>
  );
}

function GivenClaim({ fact, open }: { fact: Fact; open: () => void }) {
  const { retire } = useClaimEdits(fact, 'Memory');
  return (
    <ListRow
      size="nav"
      icon={<Icon name="lightbulb" />}
      label={fact.text}
      description={fact.at ? since(fact.at) : undefined}
      onClick={open}
      menu={
        <>
          <MenuItem icon="book" onClick={open}>
            Open in wiki
          </MenuItem>
          <MenuItem icon="archive" danger onClick={retire}>
            Retire
          </MenuItem>
        </>
      }
      tabIndex={0}
    />
  );
}
