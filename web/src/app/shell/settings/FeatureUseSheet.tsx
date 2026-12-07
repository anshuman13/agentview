import { useState, type ReactNode } from 'react';
import {
  dayNumber,
  featureRows,
  splitText,
  type Feature,
  type FeatureKind,
  type UsedFeature,
  type UseClients,
  type UseDays,
} from '../../../../../shared/workspace/featureUse';
import { ymd } from '../../../../../shared/util';
import {
  Dialog,
  Button,
  EmptyState,
  ListRow,
  LoadingBar,
  MenuItem,
  PageHeader,
  RowList,
  SectionHeader,
  SegmentedControl,
  toast,
} from '../../../ui';
import { useLoad } from '../../../ui/hooks/useLoad';
import { appSettings } from '../../appSettings';
import { fetchFeatureUse, saveHiddenFeatures } from '../../featureUseApi';

const KIND: Record<FeatureKind, string> = {
  page: 'Page',
  tab: 'Tab',
  list: 'List',
  palette: 'Palette',
  sheet: 'Sheet',
  more: 'More',
  action: 'Action',
};
const SHOWN = 5;
const SPANS = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
];

const lastUsed = (day: string, today: string) =>
  day === today ? 'today' : `${dayNumber(today) - dayNumber(day)}d ago`;

function FeatureSection<T extends Feature>({
  label,
  rows,
  meta,
  tip,
  menu,
}: {
  label: string;
  rows: T[];
  meta: (r: T) => string;
  tip?: (r: T) => string | undefined;
  menu: (r: T) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <section className="st-group">
      <SectionHeader label={label} count={rows.length} />
      <RowList label={label}>
        {shown.map((r) => (
          <ListRow key={r.id} label={r.label} description={meta(r)} tip={tip?.(r)} menu={menu(r)} />
        ))}
      </RowList>
      {shown.length < rows.length && (
        <Button variant="ghost" small className="st-more" onClick={() => setAll(true)}>
          Show all {rows.length}
        </Button>
      )}
    </section>
  );
}

const SAVE_FAILED = 'Could not save. Nothing changed, try again.';

// Every feature the Mac has counted, split into never used and used, for the last 7 or 30 days. Hidden features are listed apart.
export function FeatureUseSheet({ onClose }: { onClose: () => void }) {
  const on = appSettings.use((s) => s.featureUse);
  const hidden = appSettings.use((s) => s.hiddenFeatures);
  const [span, setSpan] = useState<7 | 30>(30);
  const [{ data: use, error }, retry] = useLoad<{
    days: UseDays;
    clients?: UseClients;
  }>(fetchFeatureUse, '');
  const today = ymd(Date.now());
  const rows = use && featureRows(use.days, today, span, use.clients);
  const usedMeta = (f: UsedFeature) => {
    const n = span === 7 ? f.n7 : f.n30;
    return `${n} ${n === 1 ? 'time' : 'times'} · ${lastUsed(f.last, today)}`;
  };
  // Kind and devices sit in the tooltip so the row keeps two facts.
  const usedTip = (f: UsedFeature) =>
    [KIND[f.kind], splitText(span === 7 ? f.split7 : f.split30)].filter(Boolean).join(' · ');
  const save = (next: string[], text: string, back: string[]) =>
    saveHiddenFeatures(next).then(
      (r) => {
        appSettings.patch({ hiddenFeatures: r.hiddenFeatures ?? [] });
        toast(text, { undo: () => void save(back, 'Undone', next) });
      },
      () => toast(SAVE_FAILED),
    );
  const menu = (f: Feature) => {
    if (!f.hideable) return null;
    const isHidden = hidden.includes(f.id);
    return (
      <MenuItem
        icon={isHidden ? 'eye' : 'eye-closed'}
        onClick={() =>
          void save(
            isHidden ? hidden.filter((id) => id !== f.id) : [...hidden, f.id],
            `${f.label} ${isHidden ? 'shown' : 'hidden'}`,
            hidden,
          )
        }
      >
        {isHidden ? 'Show' : 'Hide'}
      </MenuItem>
    );
  };
  const shown = (r: Feature) => !hidden.includes(r.id);
  const hiddenRows = rows ? [...rows.used, ...rows.never].filter((f) => !shown(f)) : [];
  return (
    <Dialog bare title="Feature use" className="st-dialog" onClose={onClose}>
      <PageHeader
        title="Feature use"
        actions={
          on && (
            <SegmentedControl
              label="Days"
              options={SPANS}
              value={String(span)}
              onChange={(v) => setSpan(v === '7' ? 7 : 30)}
            />
          )
        }
      />
      <div className="st-dialog-body">
        {error && (
          <EmptyState
            look="line"
            title="Could not load feature use"
            action={
              <Button small onClick={retry}>
                Retry
              </Button>
            }
          />
        )}
        {!rows && !error && <LoadingBar label="Loading feature use" />}
        {rows && (
          <>
            {on && (
              <FeatureSection
                label="Never used"
                rows={rows.never.filter(shown)}
                meta={(f) => KIND[f.kind]}
                menu={menu}
              />
            )}
            {on && (
              <FeatureSection label="Used" rows={rows.used.filter(shown)} meta={usedMeta} tip={usedTip} menu={menu} />
            )}
            {hiddenRows.length > 0 && (
              <FeatureSection
                label="Hidden"
                rows={hiddenRows}
                meta={(f) => ('last' in f ? usedMeta(f as UsedFeature) : KIND[f.kind])}
                tip={(f) => ('last' in f ? usedTip(f as UsedFeature) : undefined)}
                menu={menu}
              />
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
