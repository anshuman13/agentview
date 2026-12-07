import { Suspense } from 'react';
import { Guard } from './shell/Guard';
import { shownFeature } from '../../../shared/workspace/featureUse';
import { Deploy, Finance, Loading, McpPage, Settings, Sketches, Travel, Usage } from './lazy';
import { appSettings } from './appSettings';
import { slotRef } from '../ui/util';
import { PageHeader, Pane } from '../ui';

export type Page = 'deploy' | 'mcp' | 'sketches' | 'travel' | 'finance' | 'usage' | 'settings';

export const PAGES: { id: Page; icon: string; title: string }[] = [
  { id: 'deploy', icon: 'rocket', title: 'Deploy' },
  { id: 'mcp', icon: 'plug', title: 'MCP servers' },
  { id: 'sketches', icon: 'paintcan', title: 'Sketches' },
  { id: 'travel', icon: 'briefcase', title: 'Travel' },
  { id: 'finance', icon: 'graph-line', title: 'Finance' },
  { id: 'usage', icon: 'graph', title: 'Usage' },
  { id: 'settings', icon: 'settings-gear', title: 'Settings' },
];
const available = (id: Page, deploy: boolean) => id !== 'deploy' || deploy;
export const pageOn = (id: Page) => available(id, appSettings.get().deploy);
export const visiblePages = (deploy: boolean, hidden: string[]) =>
  PAGES.filter((p) => available(p.id, deploy) && shownFeature(`page:${p.id}`, hidden));
export const usePages = () =>
  visiblePages(
    appSettings.use((s) => s.deploy),
    appSettings.use((s) => s.hiddenFeatures),
  );
export const isPage = (v: string): v is Page => PAGES.some((p) => p.id === v);
// biome-ignore lint/style/noNonNullAssertion: a Page id is one of PAGES by its type
export const pageOf = (id: Page) => PAGES.find((p) => p.id === id)!;

export function PageView({ page, shown }: { page: Page; shown: boolean }) {
  const p = pageOf(page);
  return (
    <div className={`editor ${shown ? 'shown' : ''}`}>
      <Pane
        className={`page page-${page}`}
        header={
          <PageHeader
            title={p.title}
            actions={<div id={`page-${page}-extra`} ref={slotRef(`page-${page}-extra`)} className="page-extra" />}
          />
        }
      >
        <Guard retry key={page}>
          <Suspense fallback={<Loading />}>
            {page === 'mcp' ? (
              <McpPage />
            ) : page === 'sketches' ? (
              <Sketches shown={shown} />
            ) : page === 'travel' ? (
              <Travel shown={shown} />
            ) : page === 'finance' ? (
              <Finance shown={shown} />
            ) : page === 'usage' ? (
              <Usage />
            ) : page === 'settings' ? (
              <Settings />
            ) : (
              <Deploy />
            )}
          </Suspense>
        </Guard>
      </Pane>
    </div>
  );
}
