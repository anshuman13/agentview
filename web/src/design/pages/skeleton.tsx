import { Loading, LoadingBar, Panel, Skeleton } from '../../ui';
import { Story } from '../parts';

export default function SkeletonDemo() {
  return (
    <>
      <Story label="skeleton"><Panel><Skeleton rows={3} /></Panel></Story>
      <Story label="loading"><Panel><Loading /></Panel></Story>
      <Story label="loading with text"><Panel><Loading text="Loading the audit…" /></Panel></Story>
      <Story label="loading bar"><div className="ds-loadbar"><LoadingBar label="Loading the chat" /></div></Story>
    </>
  );
}
