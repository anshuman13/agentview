import { syncErrorHint } from '../../../shared/finance';
import type { WorldRow, WorldSection } from '../../../shared/world';
import { Icon } from '../ui/Icon';
import { Section } from '../ui/Section';
import { cx } from '../ui/util';
import { Sparkline } from './charts';
import type { WorldPage } from './worldApi';

const digits = (n: number) => (Math.abs(n) < 10 ? 4 : 2);
const num = (n: number) => n.toLocaleString('nb-NO', { minimumFractionDigits: digits(n), maximumFractionDigits: digits(n) });
const sign = (n: number) => `${n > 0 ? '+' : ''}${num(n)}`;
const pctText = (n: number | null) => (n === null ? '-' : `${n > 0 ? '+' : ''}${n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`);
const tone = (n: number | null) => cx('fn-num', n !== null && n > 0 && 'fn-up', n !== null && n < 0 && 'fn-down');
const when = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fix2 = (n: number) => n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lastText = (r: WorldRow) => (r.last === null ? '-' : r.kind === 'rate' ? `${fix2(r.last)}%` : num(r.last));
const noData = (r: WorldRow) => (r.status === 'unavailable' ? 'No data from IB' : 'Not synced yet');
const tags = (r: WorldRow) => [r.via, r.label, r.stale && r.day && `quote from ${r.day}`].filter(Boolean).join(' · ');

function Head({ label, section: s }: { label: string; section: WorldSection }) {
  const hint = s.error && syncErrorHint(s.error);
  return (
    <>
      <Section label={label} action={s.asOf ? <span className="fn-note">as of {when(s.asOf)}</span> : <span className="fn-note">not synced yet</span>} />
      {s.error && (
        <div className="fn-error" role="alert">
          <Icon name="error" />
          <span>Last sync failed: {s.error}{hint && <>. {hint}</>}</span>
        </div>
      )}
    </>
  );
}

function MacroTile({ row: r, onOpen }: { row: WorldRow; onOpen: (key: string) => void }) {
  const ok = r.status === 'ok' && r.last !== null;
  const extra = tags(r);
  return (
    <button type="button" className="fn-macro-tile" onClick={() => onOpen(r.key)} title={r.reason ?? (extra || undefined)}>
      <span className="fn-note">{r.name}</span>
      {ok ? (
        <>
          <span className="fn-num fn-macro-last">{lastText(r)}</span>
          <span className={tone(r.changes.day)} title={r.dayAbs !== null ? sign(r.dayAbs) : undefined}>{pctText(r.changes.day)}</span>
        </>
      ) : <span className="fn-note">{noData(r)}</span>}
      {ok && extra && <span className="fn-note fn-macro-tag">{extra}</span>}
    </button>
  );
}

export function MacroStrip({ section, onOpen }: { section: WorldSection; onOpen: (key: string) => void }) {
  return (
    <div>
      <Head label="Macro" section={section} />
      <div className="fn-macro">{section.rows.map((r) => <MacroTile key={r.key} row={r} onOpen={onOpen} />)}</div>
    </div>
  );
}

function IndexRow({ row: r, onOpen }: { row: WorldRow; onOpen: (key: string) => void }) {
  const extra = tags(r);
  const c = r.changes;
  return (
    <tr>
      <td className="fn-inst">
        <button type="button" className="fn-open fn-inst-name" onClick={() => onOpen(r.key)}>{r.name}</button>
        {extra && <span className="fn-note">{extra}</span>}
      </td>
      {r.status === 'ok' && r.last !== null ? (
        <>
          <td className="num fn-num">{lastText(r)}</td>
          <td className={cx('num', tone(c.day))}>{pctText(c.day)}</td>
          <td className={cx('num', tone(c.m1))}>{pctText(c.m1)}</td>
          <td className={cx('num', tone(c.ytd))}>{pctText(c.ytd)}</td>
          <td className={cx('num', tone(c.y1))}>{pctText(c.y1)}</td>
          <td className="num"><Sparkline closes={r.spark.closes} up={r.spark.up} /></td>
        </>
      ) : (
        <td colSpan={6} className="fn-note" title={r.reason ?? undefined}>
          {noData(r)}{r.reason && <span className="fn-gain-pct"> ({r.reason})</span>}
        </td>
      )}
    </tr>
  );
}

export function RegionSection({ name, section, onOpen }: { name: string; section: WorldSection; onOpen: (key: string) => void }) {
  if (!section.rows.length) return null;
  return (
    <div>
      <Head label={name} section={section} />
      <div className="fn-table-wrap">
        <table className="fn-table fn-indexes">
          <thead>
            <tr>
              <th>Index</th>
              <th className="num">Last</th>
              <th className="num">Day</th>
              <th className="num">1M</th>
              <th className="num">YTD</th>
              <th className="num">1Y</th>
              <th className="num">3 months</th>
            </tr>
          </thead>
          <tbody>{section.rows.map((r) => <IndexRow key={r.key} row={r} onOpen={onOpen} />)}</tbody>
        </table>
      </div>
    </div>
  );
}

export function Markets({ world, error, onOpen }: { world: WorldPage | null; error: string | null; onOpen: (key: string) => void }) {
  if (!world) return error ? <div><Section label="Markets" /><div className="fn-error" role="alert"><Icon name="error" /><span>Could not load markets: {error}</span></div></div> : null;
  return (
    <>
      <MacroStrip section={world.macro} onOpen={onOpen} />
      {world.regions.map((r) => <RegionSection key={r.name} name={r.name} section={r} onOpen={onOpen} />)}
    </>
  );
}
