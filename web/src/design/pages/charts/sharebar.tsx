import { ChartEmpty, ChartLoading, ShareBar } from '../../../ui';
import { Story } from '../../parts';
import { fmt } from './data';

export default function ShareBarDemo() {
  return (
    <>
      <Story label="shares">
        <ShareBar
          label="Currencies"
          rows={[
            { key: 'a', label: 'Krone', value: 60000, share: 0.6 },
            { key: 'b', label: 'Dollar', value: 30000, share: 0.3 },
            { key: 'c', label: 'Euro', value: 10000, share: 0.1 },
          ]}
          format={fmt}
        />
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
