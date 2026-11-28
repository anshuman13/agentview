import type { Page } from '../data/wiki/wiki';
import type { CSSProperties } from 'react';
import { nameHueVar } from '../../../../shared/nameHue';
import { Icon } from '../../ui/Icon';

// Each page gets a coloured tile, picked from its id so it stays put; the section picks the icon.
const SECTION_ICON: Record<string, string> = { Company: 'organization', Directory: 'person', Domain: 'symbol-namespace' };
export function PageTile({ page }: { page: Page }) {
  return <span className="wk-tile" style={{ '--h': nameHueVar(page.id) } as CSSProperties}><Icon name={SECTION_ICON[page.section ?? ''] ?? 'file'} /></span>;
}
