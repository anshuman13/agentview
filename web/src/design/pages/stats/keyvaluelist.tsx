import { KeyValueList } from '../../../ui';
import { Story } from '../../parts';

export default function KeyValueListDemo() {
  return (
    <>
      <Story label="facts">
        <div className="ds-list">
          <KeyValueList
            label="Company facts"
            items={[
              { label: 'Last price', value: '182.40' },
              { label: 'Day', value: '+1.2%', tone: 'gain' },
              { label: 'Market cap', value: '2.1T' },
              { label: 'Sector', value: 'Software' },
            ]}
          />
        </div>
      </Story>
      <Story label="loss and muted">
        <div className="ds-list">
          <KeyValueList
            items={[
              { label: 'Since bought', value: '-4.6%', tone: 'loss' },
              { label: 'Dividend', value: 'None', tone: 'muted' },
            ]}
          />
        </div>
      </Story>
    </>
  );
}
