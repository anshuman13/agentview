export type OneLineSite = { file: string; selector: string; route: string };

// Every place the web app cuts text, with how its full text is read. oneLine.test.ts fails on a cut not listed
// here and on a listed cut that is gone. Paths are relative to web/src. BASELINE marks cuts found on 19 Dec 2026
// that have no route yet: later tasks make them wrap or move them to OneLine, and delete the entry.
const BASELINE = 'none yet: baseline, to wrap or move to OneLine';
const TOOLTIP = 'Tooltip on hover or focus (whenTruncated)';

export const ONE_LINE: OneLineSite[] = [
  {
    file: 'design/pages/heading.tsx',
    selector: '<Heading truncate>A very long meeting title that does not fit</Heading>',
    route: BASELINE,
  },
  {
    file: 'design/pages/overlays/tooltip.tsx',
    selector: '<Tooltip text="A label too long for its box shows in full" whenTruncated>',
    route: TOOLTIP,
  },
  {
    file: 'design/pages/text.tsx',
    selector: '<Text truncate>Share the outline of the two planning sessions with the team before Friday</Text>',
    route: BASELINE,
  },
  {
    file: 'finance/Finance.tsx',
    selector: '<Tooltip text={failed} whenTruncated>',
    route: TOOLTIP,
  },
  {
    file: 'hub/board/BoardCard.tsx',
    selector: '<Tooltip text={card.title} whenTruncated>',
    route: TOOLTIP,
  },
  {
    file: 'ops/McpServiceRow.tsx',
    selector: '<Tooltip text={failed ? row.error : reason} whenTruncated={!failed} describe={failed}>',
    route: TOOLTIP,
  },
  {
    file: 'sessions/AgentRow.tsx',
    selector: '<Tooltip text={description} whenTruncated>',
    route: TOOLTIP,
  },
  {
    file: 'sessions/AgentRow.tsx',
    selector: '<Tooltip text={meta} whenTruncated>',
    route: TOOLTIP,
  },
  {
    file: 'styles/components/charts.css',
    selector: '.chart-bars-label',
    route: BASELINE,
  },
  {
    file: 'styles/components/charts.css',
    selector: '.chart-share-name',
    route: BASELINE,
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
    file: 'styles/components/data.css',
    selector: '.ask-card-title',
    route: BASELINE,
  },
  {
    file: 'styles/components/language.css',
    selector: '.lr-label',
    route: BASELINE,
  },
  {
    file: 'styles/components/language.css',
    selector: '.lr-desc',
    route: BASELINE,
  },
  {
    file: 'styles/components/language.css',
    selector: '.sh-label',
    route: BASELINE,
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
    selector: '.ph-rest',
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
    file: 'styles/components/panels.css',
    selector: '.rewind-file',
    route: BASELINE,
  },
  {
    file: 'styles/components/type.css',
    selector: '.ui-truncate',
    route: BASELINE,
  },
  {
    file: 'styles/features/assistant.css',
    selector: '.as-ghost',
    route: BASELINE,
  },
  {
    file: 'styles/features/assistant.css',
    selector: '.as-focus-name',
    route: BASELINE,
  },
  {
    file: 'styles/features/assistant.css',
    selector: '.as-nav-scan > span',
    route: BASELINE,
  },
  {
    file: 'styles/features/assistant.css',
    selector: '.as-nav-scan > span.open',
    route: BASELINE,
  },
  {
    file: 'styles/features/assistant.css',
    selector: '.tk-strip-day',
    route: BASELINE,
  },
  {
    file: 'styles/features/assistant.css',
    selector: '.tk-col-meeting',
    route: BASELINE,
  },
  {
    file: 'styles/features/board.css',
    selector: '.bd-context',
    route: BASELINE,
  },
  { file: 'styles/features/board.css', selector: '.bd-text', route: BASELINE },
  {
    file: 'styles/features/brief.css',
    selector: '.tl-name b',
    route: BASELINE,
  },
  { file: 'styles/features/brief.css', selector: '.tl-from', route: BASELINE },
  {
    file: 'styles/features/brief.css',
    selector: '.tl-name small',
    route: BASELINE,
  },
  {
    file: 'styles/features/brief.css',
    selector: '.tl-state .text',
    route: BASELINE,
  },
  {
    file: 'styles/features/brief.css',
    selector: '.tl-now .tool',
    route: BASELINE,
  },
  {
    file: 'styles/features/brief.css',
    selector: '.tl-pop :is(.tl-now .tool, .step .text)',
    route: BASELINE,
  },
  {
    file: 'styles/features/brief.css',
    selector: '.step .text',
    route: BASELINE,
  },
  {
    file: 'styles/features/changes.css',
    selector: '.scm-commit textarea::placeholder',
    route: BASELINE,
  },
  {
    file: 'styles/features/chats.css',
    selector: '.sessions .row.project .name',
    route: BASELINE,
  },
  {
    file: 'styles/features/chats.css',
    selector: '.sessions .row .branch',
    route: BASELINE,
  },
  {
    file: 'styles/features/chats.css',
    selector: '.sessions .row.live .name',
    route: BASELINE,
  },
  {
    file: 'styles/features/chats.css',
    selector: '.sessions .lines .l1 .name',
    route: BASELINE,
  },
  {
    file: 'styles/features/chats.css',
    selector: '.sessions .lines .l2 .sub',
    route: BASELINE,
  },
  {
    file: 'styles/features/chats.css',
    selector: '.sessions.workspace .row.repo-row .name',
    route: BASELINE,
  },
  {
    file: 'styles/features/chats.css',
    selector: '.sessions.workspace .row.repo-row .branch-chip',
    route: BASELINE,
  },
  {
    file: 'styles/features/chats.css',
    selector: '.chat-row .lr-desc',
    route: BASELINE,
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
    selector: '.cp-bg-label',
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
    file: 'styles/features/finance.css',
    selector: '.fn-error-text',
    route: BASELINE,
  },
  {
    file: 'styles/features/finance.css',
    selector: '.fn-macro-name',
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
  { file: 'styles/features/jobs.css', selector: '.jb-name', route: BASELINE },
  { file: 'styles/features/mcp.css', selector: '.mcp-bar h2', route: BASELINE },
  {
    file: 'styles/features/mcp.css',
    selector: '.mcp-tr .c-name .sub',
    route: BASELINE,
  },
  {
    file: 'styles/features/mcp.css',
    selector: '.mcp-tr .c-type, .mcp-tr .c-src',
    route: BASELINE,
  },
  {
    file: 'styles/features/mcp.css',
    selector: '.mcp-tr :is(.c-type, .c-src) .t',
    route: BASELINE,
  },
  {
    file: 'styles/features/mcp.css',
    selector: '.mcp-tr .c-st',
    route: BASELINE,
  },
  {
    file: 'styles/features/mcp.css',
    selector: '.mcp-tr .c-st .mcp-st-text',
    route: BASELINE,
  },
  { file: 'styles/features/mcp.css', selector: '.mcp-hit', route: BASELINE },
  {
    file: 'styles/features/mcp.css',
    selector: '.mcp-detail-name',
    route: BASELINE,
  },
  {
    file: 'styles/features/mcp.css',
    selector: '.mcp-tool .d',
    route: BASELINE,
  },
  {
    file: 'styles/features/mcp.css',
    selector: '.mcp-call .name',
    route: BASELINE,
  },
  {
    file: 'styles/features/mcp.css',
    selector: '.mcp-call .in',
    route: BASELINE,
  },
  {
    file: 'styles/features/meetings.css',
    selector: '.mt-said',
    route: BASELINE,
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
    route: BASELINE,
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
    route: BASELINE,
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.tr-failed-text',
    route: BASELINE,
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.tr-text',
    route: BASELINE,
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.tr-cmd',
    route: BASELINE,
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.tr-step > .tr-err',
    route: BASELINE,
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.tr-box-summary',
    route: BASELINE,
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.tr-doing',
    route: BASELINE,
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.tr-thought',
    route: BASELINE,
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.work-head b',
    route: BASELINE,
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.tr-alarm-label',
    route: BASELINE,
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.tr-tl-sumtext',
    route: BASELINE,
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.tr-tl-text',
    route: BASELINE,
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.tr-tl-err',
    route: BASELINE,
  },
  { file: 'styles/features/wiki.css', selector: '.wk-src', route: BASELINE },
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
    file: 'ui/ApprovalCard.tsx',
    selector: '<Tooltip text={title} whenTruncated>',
    route: TOOLTIP,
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
