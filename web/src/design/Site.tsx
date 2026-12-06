import { useEffect, useState, type MouseEvent } from 'react';
import { Guard } from '../app/shell/Guard';
import { THEME_NAMES, applyTheme, useTheme, useThemeName, type Theme } from '../app/theme';
import { copyText } from '../hub/view';
import { IconButton, SegmentedControl, Toaster } from '../ui';
import { COMPONENTS, docBySlug } from './docs';
import { GUIDES, guideBySlug } from './guides';
import { GuidePage } from './guides/GuidePage';
import { DEMOS } from './pages';
import { TokenPage } from './pages/tokens';
import { ComponentPage } from './parts';
import { TOKEN_GROUPS, type TokenGroup } from './tokens';
import { designPath, designSearch, designSlug, pageLink, parseDesignQuery } from './url';
import '../styles/features/design.css';

type NavGroup = { label: string; pages: { slug: string; name: string; summary: string }[] };

export const NAV: NavGroup[] = [
  { label: 'Guidelines', pages: GUIDES },
  { label: 'Tokens', pages: TOKEN_GROUPS },
  { label: 'Components', pages: COMPONENTS },
];

const THEMES = (Object.keys(THEME_NAMES) as Theme[]).map((t) => ({ value: t, label: THEME_NAMES[t] }));
const known = (slug: string) => NAV.some((g) => g.pages.some((p) => p.slug === slug));
const isToken = (slug: string): slug is TokenGroup => TOKEN_GROUPS.some((g) => g.slug === slug);

const replaceUrl = (search: string) => history.replaceState(null, '', `${location.pathname}${search}`);

function Overview({ go }: { go: (slug: string) => (e: MouseEvent) => void }) {
  return (
    <article className="ds-article" data-page="overview">
      <h1 className="ds-title">Design system</h1>
      <p className="ds-summary">Guidelines, tokens and components of AgentView, live in both themes</p>
      {NAV.map((g) => (
        <section key={g.label} className="ds-overview-group">
          <h2 className="ds-nav-label">{g.label}</h2>
          <ul className="ds-overview">
            {g.pages.map((p) => (
              <li key={p.slug}>
                <a href={designPath(p.slug)} onClick={go(p.slug)}>
                  {p.name}
                </a>
                <span>{p.summary}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </article>
  );
}

export function DesignPage({ path }: { path?: string } = {}) {
  const query = parseDesignQuery(location.search);
  const [theme, toggle] = useTheme();
  const themeName = useThemeName();
  const [slug, setSlug] = useState(() => designSlug(path ?? location.pathname ?? '/design'));
  // biome-ignore lint/correctness/useExhaustiveDependencies: applies the theme in the URL once, on open
  useEffect(() => {
    if (query.theme) applyTheme(query.theme);
  }, []);
  useEffect(() => {
    const pop = () => setSlug(designSlug(location.pathname));
    addEventListener('popstate', pop);
    return () => removeEventListener('popstate', pop);
  }, []);
  const page = known(slug) ? slug : '';
  const go = (to: string) => (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    history.pushState(null, '', `${designPath(to)}${location.search}`);
    setSlug(to);
    document.querySelector('.ds-main')?.scrollTo(0, 0);
  };
  const toggleTheme = () => {
    toggle();
    replaceUrl(designSearch(location.search, { theme: document.documentElement.dataset.theme as typeof theme }));
  };
  const copyLink = () => copyText(pageLink(location.origin, location.search, page, themeName), 'Link copied');
  const doc = docBySlug(page);
  const Demo = DEMOS[page];
  const guide = guideBySlug(page);
  const body = guide ? (
    <GuidePage guide={guide} />
  ) : isToken(page) ? (
    <TokenPage group={page} />
  ) : doc && Demo ? (
    <ComponentPage doc={doc} demo={<Demo />} />
  ) : (
    <Overview go={go} />
  );
  if (query.bare)
    return (
      <div className="ds-page ds-bare">
        <Guard retry>{body}</Guard>
        <Toaster />
      </div>
    );
  return (
    <div className="ds-page ds-site">
      <nav className="ds-nav" aria-label="Design system">
        <a
          className={`ds-nav-link ds-nav-home${page ? '' : ' on'}`}
          href="/design"
          aria-current={page ? undefined : 'page'}
          onClick={go('')}
        >
          Overview
        </a>
        {NAV.map((g) => (
          <div key={g.label} className="ds-nav-group">
            <div className="ds-nav-label">{g.label}</div>
            {g.pages.map((p) => (
              <a
                key={p.slug}
                className={`ds-nav-link${p.slug === page ? ' on' : ''}`}
                href={designPath(p.slug)}
                aria-current={p.slug === page ? 'page' : undefined}
                onClick={go(p.slug)}
              >
                {p.name}
              </a>
            ))}
          </div>
        ))}
      </nav>
      <div className="ds-main">
        <div className="ds-toolbar">
          <SegmentedControl
            label="Theme"
            options={THEMES}
            value={theme}
            onChange={(t) => t !== theme && toggleTheme()}
          />
          <IconButton toolbar icon="link" label="Copy link to this page" onClick={copyLink} />
        </div>
        <Guard retry key={page}>
          {body}
        </Guard>
      </div>
      <Toaster />
    </div>
  );
}
