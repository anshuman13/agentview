import { OneLine } from '../../../ui';
import { Story } from '../../parts';

export default function OneLineDemo() {
  return (
    <>
      <Story label="fits">
        <div className="ds-narrow">
          <OneLine>Composer.tsx</OneLine>
        </div>
      </Story>
      <Story label="cut">
        <div className="ds-narrow">
          <OneLine>web/src/chat/transcript/build/TaskLines.tsx</OneLine>
        </div>
      </Story>
      <Story label="in a row">
        <div className="ds-narrow">
          <OneLine inRow>server/src/session/build/runLoop.ts</OneLine>
        </div>
      </Story>
    </>
  );
}
