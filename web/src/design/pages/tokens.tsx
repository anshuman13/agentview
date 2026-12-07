import type { CSSProperties, ReactNode } from 'react';
import { useThemeName } from '../../app/theme';
import { SectionHeader } from '../../ui';
import { DoDont } from '../parts';
import { TOKEN_GROUPS, liveValue, tokensIn, type TokenGroup } from '../tokens';

const v = (name: string) => `var(${name})`;

// A sample that shows what the token does; none where a value says it all.
function sample(group: TokenGroup, name: string): ReactNode {
  const style = ((): CSSProperties | null => {
    if (group === 'colour')
      return /-(soft|fill|text)$|^--(surf-|list-(hover|selected|focus)|overlay-hover|bg|surface|raised|fg|border|accent|link|ok|warn|err|hue|c-|chart|heat|syn|diff|prio|work|personal|agent|claude|gain|loss|on-|focus$|field$|sunken|scrim|hover|selected|group-card|white|meta-fg|modified|hairline)/.test(
        name,
      )
        ? { background: v(name) }
        : null;
    if (group === 'type')
      return /-weight$/.test(name)
        ? { fontWeight: v(name) }
        : /^--font/.test(name)
          ? { fontFamily: v(name) }
          : /^--(text-(?!reading-line)|code-fs)/.test(name)
            ? { fontSize: v(name) }
            : null;
    if (group === 'spacing') return { width: v(name) };
    if (group === 'radius') return { borderRadius: v(name) };
    if (group === 'elevation') return /^--z-/.test(name) ? null : { boxShadow: v(name) };
    return null;
  })();
  if (!style) return null;
  if (group === 'type')
    return (
      <span className="ds-type-sample" style={style}>
        Aa
      </span>
    );
  return <span className={`ds-sample ds-sample-${group}`} style={style} />;
}

const GUIDE: Record<TokenGroup, [string, string]> = {
  colour: [
    'The accent for interaction only: focus, selection, links, the one primary action',
    'Colour as decoration, or a status colour without a word or icon',
  ],
  type: ['Two sizes per screen, body and meta, with weight for hierarchy', 'A literal font size in feature CSS'],
  spacing: ['Space from the --space-* scale (2, 4, 6, 8, 12, 16, 24)', 'A one-off margin such as 13px'],
  radius: [
    'The radius of the component it is: --r-control for controls, --r-menu for menus, --r-dialog for dialogs',
    'A literal border-radius in feature CSS',
  ],
  elevation: ['Shadows only on menus, popovers and dialogs', 'A shadow on a panel or card, or a numeric z-index'],
  motion: [
    '--t-quick for hover, --t-open for overlays, both on --curve',
    'Motion as the only sign that something changed',
  ],
};

export function TokenPage({ group }: { group: TokenGroup }) {
  useThemeName();
  // biome-ignore lint/style/noNonNullAssertion: a TokenGroup is one of the TOKEN_GROUPS slugs by its type
  const meta = TOKEN_GROUPS.find((g) => g.slug === group)!;
  return (
    <article className="ds-article" data-page={group}>
      <h1 className="ds-title">{meta.name}</h1>
      <p className="ds-summary">{meta.summary}</p>
      <SectionHeader label="Tokens" count={tokensIn(group).length} />
      <table className="ds-props ds-tokens">
        <thead>
          <tr>
            <th>Token</th>
            <th>Value</th>
            <th>Sample</th>
          </tr>
        </thead>
        <tbody>
          {tokensIn(group).map((name) => (
            <tr key={name}>
              <td>
                <code>{name}</code>
              </td>
              <td>
                <code>{liveValue(name)}</code>
              </td>
              <td>{sample(group, name)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <SectionHeader label="Do and don't" />
      <DoDont good={GUIDE[group][0]} bad={GUIDE[group][1]} />
    </article>
  );
}
