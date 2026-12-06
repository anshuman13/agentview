import { ChartEmpty, ChartLoading, HeatLegend, Treemap, type HeatTile } from '../../../ui';
import { Story } from '../../parts';

const tile = (symbol: string, value: number, step: number, pct: string): HeatTile => ({
  key: symbol,
  symbol,
  value,
  step,
  pct,
  title: `${symbol} ${pct}`,
});

const TILES = [
  tile('ALFA', 900, 2, '+1.4%'),
  tile('BETA', 600, -1, '-0.6%'),
  tile('GAMA', 400, 0, '+0.1%'),
  tile('DELT', 250, 3, '+2.8%'),
  tile('EPSI', 150, -3, '-2.4%'),
  tile('ZETA', 80, -2, '-1.2%'),
];

export default function TreemapDemo() {
  return (
    <>
      <Story label="legend">
        <HeatLegend />
      </Story>
      <Story label="heatmap">
        <Treemap label="Day change by company" tiles={TILES} onOpen={() => undefined} />
      </Story>
      <Story label="empty">
        <ChartEmpty />
      </Story>
      <Story label="loading">
        <ChartLoading />
      </Story>
    </>
  );
}
