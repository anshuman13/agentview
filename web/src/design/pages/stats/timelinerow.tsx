import { SectionHeader, TimelineRow } from '../../../ui';
import { Story } from '../../parts';

const noop = () => undefined;

export default function TimelineRowDemo() {
  return (
    <>
      <Story label="itinerary day">
        <div className="ds-list">
          <SectionHeader label="Fri 12 Jun" />
          <TimelineRow time="07:40" icon="rocket" title="Flight to Lisbon" meta="Gate B4, seat 14C" />
          <TimelineRow time="12:30" icon="home" title="Check in at the hotel" meta="Rua Nova 12" />
          <TimelineRow time="19:00" title="Dinner" meta="Booked for two" last />
        </div>
      </Story>
      <Story label="clickable, selected">
        <div className="ds-list">
          <TimelineRow time="09:00" title="Museum" meta="Tickets in Receipts" onClick={noop} selected />
          <TimelineRow time="14:00" title="Walk by the river" onClick={noop} last />
        </div>
      </Story>
    </>
  );
}
