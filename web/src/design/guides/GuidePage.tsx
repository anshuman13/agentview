import { DoDont } from '../parts';
import { toHtml } from '../../workspace/docs/markdownRender';
import { EXAMPLES } from './examples';
import { parseGuide, type Example, type Guide } from './index';
import '../../styles/features/doc.css';

// Links between guides (principles.md) open the guide page; links out of docs/design go to the repo docs untouched.
const guideLinks = (html: string) =>
  html.replace(/href="([a-z-]+)\.md(#[^"]*)?"/g, (_, slug: string, hash = '') => `href="/design/${slug}${hash}"`);

function Shown({ ex }: { ex: Example }) {
  if ('text' in ex) return <span className="ds-guide-text">{ex.text}</span>;
  const Live = EXAMPLES[ex.id];
  return Live ? <Live /> : <span className="ds-guide-text">Missing example {ex.id}</span>;
}

export function GuidePage({ guide }: { guide: Guide }) {
  return (
    <article className="ds-article" data-page={guide.slug}>
      <h1 className="ds-title">{guide.name}</h1>
      <p className="ds-summary">{guide.summary}</p>
      {parseGuide(guide.source).map((p, i) =>
        p.kind === 'md' ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: a guide's parts are fixed for the page
          <div key={i} className="doc ds-guide" dangerouslySetInnerHTML={{ __html: guideLinks(toHtml(p.text).html) }} />
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: a guide's parts are fixed for the page
          <DoDont key={i} good={<Shown ex={p.good} />} bad={<Shown ex={p.bad} />} />
        ),
      )}
    </article>
  );
}
