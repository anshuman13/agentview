export type OneLineSite = { file: string; selector: string; route: string };

// Every place the web app cuts text, with how its full text is read. oneLine.test.ts fails on a cut not listed
// here and on a listed cut that is gone. Paths are relative to web/src. Only the one-line kinds stay here (tabs,
// status bar items, quick input rows, chart labels, buttons, badges, chips, file paths) and clamps with an expand.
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
    route: 'button: fixed short labels; a button with a variable label (composer mode and folder) has a Tooltip',
  },
  {
    file: 'styles/components/language.css',
    selector: '.tok-label',
    route: 'chip: Token shows its full text in a Tooltip (ui/Token.tsx)',
  },
  {
    file: 'styles/components/type.css',
    selector: '.ui-oneline',
    route: 'OneLine: Tooltip on hover or focus, a click or Enter opens it to wrap (ui/OneLine.tsx)',
  },
  {
    file: 'styles/features/chats.css',
    selector: '.sessions.workspace .row.repo-row .branch-chip',
    route: 'chip: Tooltip on hover (sessions/pickers/RepoRow.tsx)',
  },
  {
    file: 'styles/features/code.css',
    selector: '.cd-crumb',
    route: 'editor breadcrumb (file path): the path Tooltip shows it in full',
  },
  {
    file: 'styles/features/code.css',
    selector: '.cd-crumb-name',
    route: 'editor breadcrumb (file path): the path Tooltip shows it in full',
  },
  {
    file: 'styles/features/composer.css',
    selector: '.cp-mode .bt-label > span',
    route: 'button: the mode button Tooltip names the mode',
  },
  {
    file: 'styles/features/composer.css',
    selector: '.cp-dir .bt-label > span',
    route: 'button: the folder button Tooltip shows the full path',
  },
  {
    file: 'styles/features/design.css',
    selector: '.ds-truncate',
    route: 'demo of the whenTruncated Tooltip on the Tooltip design page',
  },
  {
    file: 'styles/features/graph.css',
    selector: '.graph-ref-name',
    route: 'badge: the ref Tooltip shows the full name',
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
    file: 'styles/features/pending.css',
    selector: '.pd-clip',
    route: 'Show more under the value expands it in place',
  },
  {
    file: 'styles/features/terminal.css',
    selector: '.term-tab .term-tab-name',
    route: 'terminal tab: the tab Tooltip shows the full name',
  },
  {
    file: 'styles/features/transcript.css',
    selector: '.tr-user-text.folded',
    route: 'Show more under the message expands it in place (Folded)',
  },
  {
    file: 'styles/features/workbench.css',
    selector: '.titlebar-title',
    route:
      'window title (the project name, a status bar kind): the status bar project item Tooltip shows its full path',
  },
  {
    file: 'styles/features/workbench.css',
    selector: '.statusbar .item',
    route: 'status bar item: each item has a Tooltip, and the bar hides low-priority items before cutting',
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
