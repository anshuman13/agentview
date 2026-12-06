import { Loading, LoadingBar, Skeleton } from '../../ui';
import { Story } from '../parts';

export default function SkeletonDemo() {
  return (
    <>
      <Story label="skeleton">
        <div className="ds-list">
          <Skeleton rows={3} />
        </div>
      </Story>
      <Story label="loading">
        <div className="ds-list">
          <Loading />
        </div>
      </Story>
      <Story label="loading with text">
        <div className="ds-list">
          <Loading text="Loading the audit…" />
        </div>
      </Story>
      <Story label="loading bar">
        <div className="ds-loadbar">
          <LoadingBar label="Loading the chat" />
        </div>
      </Story>
    </>
  );
}
