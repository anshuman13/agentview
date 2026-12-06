import { BarChart, ChartLoading, PairBars, chartColor } from '../../../ui';
import { Story } from '../../parts';
import { fmt } from './data';

export default function BarChartDemo() {
  return (
    <>
      <Story label="signed">
        <BarChart
          label="Gain per holding"
          rows={[
            { key: 'a', label: 'Alpha', value: 1240 },
            { key: 'b', label: 'Beta', value: 380 },
            { key: 'c', label: 'Gamma', value: -520 },
            { key: 'd', label: 'Delta', value: -90 },
          ]}
          format={fmt}
        />
      </Story>
      <Story label="pairs">
        <PairBars
          label="Gross and net per month"
          rows={[
            { key: 'jan', label: 'January', values: [52000, 36000] },
            { key: 'feb', label: 'February', values: [52000, 35500] },
            { key: 'mar', label: 'March', values: [61000, 41000] },
          ]}
          series={[
            { label: 'Gross', color: chartColor(0) },
            { label: 'Net', color: chartColor(1) },
          ]}
          format={fmt}
        />
      </Story>
      <Story label="empty">
        <BarChart label="Gain per holding" rows={[]} format={fmt} />
      </Story>
      <Story label="loading">
        <ChartLoading />
      </Story>
    </>
  );
}
