import { Banner, Button } from '../../ui';
import { Story } from '../parts';

export default function BannerDemo() {
  const noop = () => undefined;
  return (
    <>
      <Story label="looks">
        <div className="ds-list">
          <Banner icon="sync">Reconnecting to the hub… Last synced 10:42</Banner>
          <Banner look="warn">Calendar not updated: token expired</Banner>
          <Banner look="err">Sync failed. Your changes are kept on this device.</Banner>
        </div>
      </Story>
      <Story label="action and close">
        <div className="ds-list">
          <Banner
            look="err"
            action={
              <Button variant="ghost" small onClick={noop}>
                Retry
              </Button>
            }
            onClose={noop}
          >
            Sync failed. Your changes are kept on this device.
          </Banner>
        </div>
      </Story>
      <Story label="long text">
        <div className="ds-list ds-narrow">
          <Banner look="warn">Calendar not updated: the work account needs to be connected again in Settings</Banner>
        </div>
      </Story>
    </>
  );
}
