import { Axis, ChartEmpty, ChartLoading, ChartTooltip, Legend, chartColor } from '../../../ui';
import { Story } from '../../parts';

export default function ChartPartsDemo() {
  return (
    <>
      <Story label="axis">
        <Axis dir="x" ends={['1 Jan 2026', '31 Mar 2026']} />
      </Story>
      <Story label="legend">
        <Legend items={[0, 1, 2, 3].map((i) => ({ key: `${i}`, label: `Series ${i + 1}`, color: chartColor(i) }))} />
      </Story>
      <Story label="tooltip">
        <div className="chart-area chart-curve">
          <ChartTooltip
            x={10}
            title="14 Feb 2026"
            rows={[
              { key: 'a', color: chartColor(0), label: 'Fund', value: '104' },
              { key: 'b', color: chartColor(1), label: 'Index A', value: '101' },
            ]}
          />
        </div>
      </Story>
      <Story label="empty">
        <ChartEmpty text="No values in this range" />
      </Story>
      <Story label="loading">
        <ChartLoading />
      </Story>
    </>
  );
}
