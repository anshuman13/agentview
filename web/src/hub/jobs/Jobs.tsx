import { useRef } from 'react';
import { useAssistantData } from '../data';
import { JOB_PRESETS, type JobPreset } from '../tasks/data/presets';
import { rowKey } from '../data/sync';
import type { Job, Run } from '../wiki/data/wiki';
import { Badge, Button, IconButton, EmptyState, ListRow, MenuItem, MenuSeparator, RowList } from '../../ui';
import { setView, useView } from '../view';
import { useScrolledHeader } from '../scrolledHeader';
import { CodexHead } from '../CodexHead';
import { useMinute } from '../tasks/split';
import '../../styles/features/wiki.css';
import '../../styles/features/meetings.css';
import '../../styles/features/jobs.css';
import { Autopilot } from './Autopilot';
import { AutopilotPage } from './AutopilotPage';
import { JobPage } from './JobPage';
import { canRunNow, describe, jobState, newJob, removeJob, rowNote, runNow, useJobs } from './schedule';
import { jobName } from '../../../../shared/util';

type Jobs = ReturnType<typeof useJobs>;

function JobRow({
  j,
  runs,
  paused,
  now,
  store,
  enable,
}: {
  j: Job;
  runs: Run[];
  paused: Jobs['paused'];
  now: number;
  store: Jobs['store'];
  enable: Jobs['enable'];
}) {
  const state = jobState(j, runs, now, paused);
  return (
    <ListRow
      size="nav"
      className={j.enabled ? 'jb-row' : 'jb-row off'}
      label={jobName(j)}
      description={[describe(j.schedule), rowNote(j, runs, now, paused)].filter(Boolean).join(' · ')}
      trailing={state && <Badge {...state} />}
      onClick={() => setView({ open: rowKey(j) })}
      menu={
        <>
          <MenuItem icon="play" disabled={!canRunNow(j, runs, now)} onClick={() => runNow(store, j)}>
            Run now
          </MenuItem>
          <MenuItem icon="edit" onClick={() => setView({ open: rowKey(j) })}>
            Edit
          </MenuItem>
          <MenuItem icon={j.enabled ? 'circle-slash' : 'play'} onClick={() => enable(j, !j.enabled)}>
            {j.enabled ? 'Disable' : 'Enable'}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon="trash" danger onClick={() => removeJob(store, j)}>
            Delete
          </MenuItem>
        </>
      }
    />
  );
}

function JobsList({ onMenu }: { onMenu: () => void }) {
  const pull = { ref: useRef<HTMLDivElement>(null) };
  useScrolledHeader(pull.ref, true);
  useMinute();
  const { jobs, runs, paused, store, filter, enable } = useJobs();
  const now = Date.now();
  const add = (preset?: JobPreset) => {
    const row = newJob(filter === 'personal' ? 'personal' : 'work', preset);
    void store.editRow('jobs', row, { name: row.name, schedule: row.schedule, prompt: row.prompt, enabled: 1 });
    setView({ open: rowKey(row) });
  };
  return (
    <div className="wk narrow">
      <CodexHead
        title="Routines"
        onMenu={onMenu}
        action={<IconButton icon="add" label="New job" onClick={() => add()} />}
      />
      <div className="wk-scroll" ref={pull.ref}>
        <div className="mt-page jb-page">
          <Autopilot />
          {jobs.length > 0 && (
            <RowList label="Routines" className="ui-group">
              {jobs.map((j) => (
                <JobRow key={rowKey(j)} j={j} runs={runs} paused={paused} now={now} store={store} enable={enable} />
              ))}
            </RowList>
          )}
          {!jobs.length && (
            <EmptyState
              look="line"
              size="md"
              icon="history"
              area="jobs"
              title="No jobs yet"
              hint="A job runs a prompt on a schedule, can add tasks, and sends you the result"
            />
          )}
          {!jobs.length && (
            <div className="jb-presets">
              {Object.values(JOB_PRESETS).map((p) => (
                <Button key={p.name} small icon="sparkle" onClick={() => add(p)}>
                  {p.name}
                </Button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function Jobs({ onMenu }: { onMenu: () => void }) {
  const { open } = useView();
  const snap = useAssistantData();
  if (open === 'autopilot') return <AutopilotPage />;
  const j = open ? snap.jobs.find((x) => !x.deleted && rowKey(x) === open) : undefined;
  if (j) return <JobPage j={j} />;
  return <JobsList onMenu={onMenu} />;
}
