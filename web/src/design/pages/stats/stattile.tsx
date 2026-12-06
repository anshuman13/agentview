import { Inline, LineChart, statChange, StatTile } from '../../../ui';
import { Story } from '../../parts';
import { fmt, ONE } from '../charts/data';

export default function StatTileDemo() {
  return (
    <>
      <Story label="gain">
        <StatTile label="Total value" value="128 400 kr" change={statChange(128400, 120000)} note="since 1 Jan" />
      </Story>
      <Story label="loss">
        <StatTile label="Total value" value="96 200 kr" change={statChange(96200, 101000)} note="last month" />
      </Story>
      <Story label="flat">
        <StatTile label="Cash" value="4 000 kr" change={statChange(4000, 4000)} />
      </Story>
      <Story label="no base">
        <StatTile label="New account" value="1 500 kr" change={statChange(1500, null)} note="opened this week" />
      </Story>
      <Story label="beside a chart">
        <Inline gap="16" align="start">
          <StatTile label="Total value" value="128 400 kr" change={statChange(128400, 120000)} />
          <LineChart series={ONE} format={fmt} label="Value over the year" area />
        </Inline>
      </Story>
    </>
  );
}
