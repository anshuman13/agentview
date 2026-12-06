import { PageHeader, SearchBox, Toolbar } from '../../ui';
import { Story } from '../parts';

const noop = () => {};

export default function PageHeaderDemo() {
  return (
    <>
      <Story label="title">
        <div className="ds-list">
          <PageHeader title="Settings" />
        </div>
      </Story>
      <Story label="search and actions">
        <div className="ds-list">
          <PageHeader
            title="Tasks"
            search={<SearchBox value="" onChange={noop} label="Search tasks" />}
            actions={<Toolbar label="Tasks" actions={[{ icon: 'add', label: 'New task', onClick: noop }]} />}
          />
        </div>
      </Story>
    </>
  );
}
