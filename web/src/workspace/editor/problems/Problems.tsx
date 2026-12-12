import { useState } from 'react';
import { FilterChip, IconButton, ListRow, SearchBox, Spinner } from '../../../ui';
import { activeEditorView } from '../commands';
import {
  groupProblems,
  problemsPanel,
  setWholeProject,
  showProblem,
  shownProblems,
  useProblems,
  useProjectProblems,
  type Severity,
} from './problemStore';

const SEVERITY_LABELS: [Severity, string][] = [
  ['error', 'Errors'],
  ['warning', 'Warnings'],
  ['info', 'Infos'],
];
const ICONS: Record<Severity, string> = { error: 'error', warning: 'warning', info: 'info' };

// ⇧⌘M's panel under the editor: the diagnostics of every open file, or with Whole project of every file in the
// TypeScript or pyright project, grouped by file; a click opens the problem.
export function Problems() {
  const panel = problemsPanel.use();
  useProblems();
  const project = useProjectProblems();
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  if (!panel.open) return null;
  const groups = groupProblems(shownProblems(), panel);
  const total = groups.reduce((n, g) => n + g.problems.length, 0);
  const close = () => {
    problemsPanel.set({ ...panel, open: false });
    activeEditorView()?.focus();
  };
  const toggleSeverity = (s: Severity) =>
    problemsPanel.set({
      ...panel,
      severities: panel.severities.includes(s) ? panel.severities.filter((x) => x !== s) : [...panel.severities, s],
    });
  const toggleFile = (path: string) => {
    const next = new Set(shut);
    if (!next.delete(path)) next.add(path);
    setShut(next);
  };
  return (
    <section className="cd-refs" aria-label="Problems">
      <div className="cd-refs-bar">
        <span className="small" role="status">
          {total
            ? `${total} ${total === 1 ? 'problem' : 'problems'} in ${groups.length} ${groups.length === 1 ? 'file' : 'files'}`
            : 'No problems'}
          {panel.whole && project.more > 0 && ` (${project.more} files not checked in time)`}
        </span>
        <span className="cd-problems-filter">
          {panel.whole && project.running && <Spinner size="sm" label="Checking the project" />}
          <FilterChip on={panel.whole} onClick={() => setWholeProject(!panel.whole)}>
            Whole project
          </FilterChip>
          <SearchBox
            value={panel.text}
            label="Filter problems"
            onChange={(text) => problemsPanel.set({ ...panel, text })}
          />
          {SEVERITY_LABELS.map(([s, label]) => (
            <FilterChip key={s} on={panel.severities.includes(s)} onClick={() => toggleSeverity(s)}>
              {label}
            </FilterChip>
          ))}
          <IconButton icon="close" label="Close Problems" toolbar onClick={close} />
        </span>
      </div>
      <div className="cd-refs-list" role="tree" aria-label="Problems by file">
        {groups.map((g) => {
          const open = !shut.has(g.path);
          return [
            <ListRow
              key={g.path}
              size="nav"
              role="treeitem"
              aria-expanded={open}
              expanded={open}
              label={g.path}
              trailing={<span className="small">{g.problems.length}</span>}
              onClick={() => toggleFile(g.path)}
              onKeyDown={(e) => e.key === 'Escape' && close()}
              tabIndex={0}
            />,
            ...(open
              ? g.problems.map((p) => (
                  <ListRow
                    key={`${p.path}:${p.line}:${p.col}:${p.source}:${p.message}`}
                    size="nav"
                    role="treeitem"
                    indent={1}
                    expanded={null}
                    icon={ICONS[p.severity]}
                    label={p.message}
                    description={`${p.source} [Ln ${p.line}, Col ${p.col}]`}
                    onClick={() => showProblem(p)}
                    onKeyDown={(e) => e.key === 'Escape' && close()}
                    tabIndex={0}
                  />
                ))
              : []),
          ];
        })}
      </div>
    </section>
  );
}
