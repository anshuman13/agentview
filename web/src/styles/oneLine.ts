export type OneLineSite = { file: string; selector: string; route: string };

// Every place the web app cuts text, with how its full text is read. oneLine.test.ts fails on a cut not listed
// here and on a listed cut that is gone. Paths are relative to web/src. BASELINE marks cuts found on 19 Dec 2026
// that have no route yet: later tasks make them wrap or move them to OneLine, and delete the entry.
const BASELINE = 'none yet: baseline, to wrap or move to OneLine';
const TOOLTIP = 'Tooltip on hover or focus (whenTruncated)';

export const ONE_LINE: OneLineSite[] = [
  {
    file: 'design/pages/overlays/tooltip.tsx',
    selector: '<Tooltip text="A label too long for its box shows in full" whenTruncated>',
    route: TOOLTIP,
  },
  {
    file: 'styles/components/charts.css',
    selector: '.chart-bars-label',
    route: 'chart axis label: the row Tooltip shows the full label and value',
  },
  {
    file: 'styles/components/data.css',
    selector: '.kv-label',
    route: BASELINE,
  },
  {
    file: 'styles/components/data.css',
    selector: '.tl-title, .tl-meta',
    route: BASELINE,
  },
  {
    file: 'styles/components/language.css',
    selector: '.lr-one .lr-label',
    route: 'Row label tooltip (ListRow oneLine: file tree and commit graph rows only)',
  },
  {
    file: 'styles/components/language.css',
    selector: '.lr-one .lr-desc',
    route: 'Row label tooltip (ListRow oneLine: file tree and commit graph rows only)',
  },
  {
    file: 'styles/components/language.css',
    selector: '.bt-label',
    route: BASELINE,
  },
  {
    file: 'styles/components/language.css',
    selector: '.tile-title',
    route: BASELINE,
  },
  {
    file: 'styles/components/language.css',
    selector: '.tile-meta',
    route: BASELINE,
  },
  {
    file: 'styles/components/language.css',
    selector: '.tok-label',
    route: BASELINE,
  },
  {
    file: 'styles/components/language.css',
    selector: '.fr-hint',
    route: BASELINE,
  },
  {
    file: 'styles/components/language.css',
    selector: '.bn-text',
    route: BASELINE,
  },
  {
    file: 'styles/components/language.css',
    selector: '.sr-hint',
    route: BASELINE,
  },
  {
    file: 'styles/components/lists.css',
    selector: '.tree .name',
    route: BASELINE,
  },
  {
    file: 'styles/components/lists.css',
    selector: '.section-head .label',
    route: BASELINE,
  },
  {
    file: 'styles/components/panels.css',
    selector: '.switcher li > span:first-child',
    route: BASELINE,
  },
  {
    file: 'styles/components/panels.css',
    selector: '.switcher li .detail',
    route: BASELINE,
  },
  {
    file: 'styles/components/type.css',
    selector: '.ui-oneline',
    route: 'OneLine: Tooltip on hover or focus, a click or Enter opens it to wrap (ui/OneLine.tsx)',
  },
  {
    file: 'styles/features/changes.css',
    selector: '.scm-commit textarea::placeholder',
    route: BASELINE,
  },
  {
    file: 'styles/features/chats.css',
    selector: '.sessions.workspace .row.repo-row .branch-chip',
    route: 'chip: Tooltip on hover (sessions/pickers/RepoRow.tsx)',
  },
  {
    file: 'styles/features/code.css',
    selector: '.cd-compare-name',
    route: BASELINE,
  },
  { file: 'styles/features/code.css', selector: '.cd-crumb', route: BASELINE },
  {
    file: 'styles/features/code.css',
    selector: '.cd-crumb-name',
    route: BASELINE,
  },
  { file: 'styles/features/code.css', selector: '.csv-count', route: BASELINE },
  {
    file: 'styles/features/code.css',
    selector: ".cd-refs-bar > [role='status']",
    route: BASELINE,
  },
  {
    file: 'styles/features/composer.css',
    selector: '.cp-mode .bt-label > span',
    route: BASELINE,
  },
  {
    file: 'styles/features/composer.css',
    selector: '.cp-dir .bt-label > span',
    route: BASELINE,
  },
  {
    file: 'styles/features/composer.css',
    selector: '.cp-stats',
    route: BASELINE,
  },
  {
    file: 'styles/features/composer.css',
    selector: '.cp-detail',
    route: BASELINE,
  },
  {
    file: 'styles/features/composer.css',
    selector: '.cp-el-card span',
    route: BASELINE,
  },
  {
    file: 'styles/features/connect.css',
    selector: '.macs .mac-name',
    route: BASELINE,
  },
  {
    file: 'styles/features/design.css',
    selector: '.ds-nav-link',
    route: BASELINE,
  },
  {
    file: 'styles/features/design.css',
    selector: '.ds-truncate',
    route: BASELINE,
  },
  {
    file: 'styles/features/explorer.css',
    selector: '.ex-hit-text',
    route: BASELINE,
  },
  {
    file: 'styles/features/graph.css',
    selector: '.graph-ref-name',
    route: BASELINE,
  },
  {
    file: 'styles/features/graph.css',
    selector: '.scm-fetched',
    route: BASELINE,
  },
  {
    file: 'styles/features/graph.css',
    selector: '.graph-details-meta > :nth-child(2), .graph-details-date',
    route: BASELINE,
  },
  {
    file: 'styles/features/graph.css',
    selector: '.graph-history-of',
    route: BASELINE,
  },
  {
    file: 'styles/features/graph.css',
    selector: '.scm-output-args',
    route: BASELINE,
  },
  {
    file: 'styles/features/mcp.css',
    selector: '.mcp-tool .d',
    route: 'Show more under the description expands it in place',
  },
  {
    file: 'styles/features/mcp.css',
    selector: '.mcp-call .in',
    route: 'Tooltip on hover; a click on the call row opens its full input',
  },
  {
    file: 'styles/features/palette.css',
    selector: '.palette-label',
    route: BASELINE,
  },
  {
    file: 'styles/features/palette.css',
    selector: '.palette-desc',
    route: BASELINE,
  },
  {
    file: 'styles/features/palette.css',
    selector: '.palette-detail',
    route: BASELINE,
  },
  {
    file: 'styles/features/palette.css',
    selector: '.palette-foot',
    route: BASELINE,
  },
  {
    file: 'styles/features/palette.css',
    selector: '.switcher li .fs-name',
    route: BASELINE,
  },
  {
    file: 'styles/features/palette.css',
    selector: '.switcher li .fs-dir',
    route: BASELINE,
  },
  {
    file: 'styles/features/pending.css',
    selector: '.pd-clip',
    route: 'Show more under the value expands it in place',
  },
  {
    file: 'styles/features/terminal.css',
    selector: '.panel-head > .muted',
    route: BASELINE,
  },
  {
    file: 'styles/features/terminal.css',
    selector: '.term-tab .term-tab-name',
    route: BASELINE,
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.tr-user-text.folded',
    route: 'Show more under the message expands it in place (Folded)',
  },
  {
    file: 'styles/features/workbench.css',
    selector: '.titlebar-title',
    route: BASELINE,
  },
  {
    file: 'styles/features/workbench.css',
    selector: '.beside-head .name',
    route: BASELINE,
  },
  {
    file: 'styles/features/workbench.css',
    selector: '.statusbar .item',
    route: BASELINE,
  },
  {
    file: 'ui/Banner.tsx',
    selector: '<Tooltip text={children} whenTruncated>',
    route: TOOLTIP,
  },
  {
    file: 'ui/ListRow.tsx',
    selector: 'whenTruncated={!tipAlways}',
    route: TOOLTIP,
  },
  {
    file: 'ui/ListRow.tsx',
    selector: '<Tooltip text={tip} whenTruncated describe={false}>',
    route: TOOLTIP,
  },
  {
    file: 'ui/Token.tsx',
    selector: '<Tooltip text={full} whenTruncated={full === label}>',
    route: TOOLTIP,
  },
  {
    file: 'workspace/files/Explorer.tsx',
    selector: '<Tooltip text={r.path} whenTruncated>',
    route: TOOLTIP,
  },
];
