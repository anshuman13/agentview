import { ChartLoading, CurveChart, LineChart, chartColor } from '../../../ui';
import { Story } from '../../parts';
import { FIVE, ONE, THREE, fmt } from './data';

export default function LineChartDemo() {
  return (
    <>
      <Story label="one series">
        <LineChart label="Value" series={ONE} format={fmt} />
      </Story>
      <Story label="area">
        <LineChart label="Value" series={ONE} format={fmt} area />
      </Story>
      <Story label="three series, end labels">
        <LineChart label="Fund against two indexes" series={THREE} baseline={100} format={fmt} />
      </Story>
      <Story label="more than three, legend">
        <LineChart label="Five series" series={FIVE} format={fmt} />
      </Story>
      <Story label="markers">
        <LineChart
          label="Price"
          series={ONE}
          markers={[
            { day: ONE[0].points[4].day, kind: 'buy', label: 'Bought 10' },
            { day: ONE[0].points[14].day, kind: 'sell', label: 'Sold 5' },
          ]}
          format={fmt}
        />
      </Story>
      <Story label="curve">
        <CurveChart
          label="Term curve"
          points={[
            { label: '1M', values: [18, 20] },
            { label: '2M', values: [19, 20.5] },
            { label: '3M', values: [20, 21] },
            { label: '6M', values: [21.5, 21.2] },
          ]}
          lines={[
            { label: 'Today', color: chartColor(0) },
            { label: 'Last week', color: 'var(--fg-muted)' },
          ]}
          format={fmt}
        />
      </Story>
      <Story label="empty">
        <LineChart label="Value" series={[]} format={fmt} />
      </Story>
      <Story label="loading">
        <ChartLoading />
      </Story>
    </>
  );
}
