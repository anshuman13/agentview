import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'bun:test';
import { Avatar, initials, Progress, Spinner, Table, TabPanel, Tabs, tabId, tabPanelId } from './Data';

const html = renderToStaticMarkup;
const ITEMS = [
  { id: 'open', label: 'Open' },
  { id: 'done', label: 'Done', onClose: () => {}, closeLabel: 'Close done' },
];

describe('Tabs', () => {
  it('is a tablist of tabs with aria-selected and aria-controls, one in the tab order', () => {
    const s = html(<Tabs id="t" label="Tasks" items={ITEMS} value="done" onChange={() => {}} />);
    expect(s).toContain('role="tablist" aria-label="Tasks"');
    expect(s.match(/role="tab"/g)).toHaveLength(2);
    expect(s).toContain(
      `id="${tabId('t', 'open')}" data-tab="open" role="tab" aria-selected="false" aria-controls="${tabPanelId('t', 'open')}" tabindex="-1"`,
    );
    expect(s).toContain(`aria-selected="true" aria-controls="${tabPanelId('t', 'done')}" tabindex="0"`);
    expect(s).toContain('tabindex="-1" aria-label="Close done"');
  });

  it('names an icon-only tab by its title', () => {
    const s = html(
      <Tabs
        variant="bar"
        label="Editor"
        items={[{ id: 'x', label: null, title: 'Explorer', icon: <i /> }]}
        value={null}
        onChange={() => {}}
      />,
    );
    expect(s).toContain('aria-label="Explorer" tabindex="0"');
    expect(s).toContain('role="tooltip"');
  });

  it('labels its panel by the tab', () => {
    const s = html(
      <TabPanel tabs="t" id="open">
        x
      </TabPanel>,
    );
    expect(s).toContain(`role="tabpanel" id="${tabPanelId('t', 'open')}" aria-labelledby="${tabId('t', 'open')}"`);
  });
});

describe('Table', () => {
  const columns = [
    { key: 'name', header: 'Name' },
    { key: 'sum', header: 'Sum', align: 'end' as const },
  ];
  it('renders a labelled table with column headers and cells', () => {
    const s = html(<Table label="Costs" columns={columns} rows={[{ name: 'Rent', sum: 100 }]} />);
    expect(s).toContain('aria-label="Costs"');
    expect(s.match(/<th scope="col"/g)).toHaveLength(2);
    expect(s).toContain('>100</td>');
  });
  it('spans the empty text over every column', () => {
    expect(html(<Table columns={columns} rows={[]} empty="No costs" />)).toContain('colSpan="2">No costs</td>');
  });
});

describe('Avatar', () => {
  it('shows initials as a named image, or the picture', () => {
    expect(initials('Kari Nordmann')).toBe('KN');
    expect(initials('ola')).toBe('OL');
    expect(html(<Avatar name="Kari Nordmann" />)).toContain('role="img" aria-label="Kari Nordmann"');
    expect(html(<Avatar name="Kari" src="k.png" />)).toContain('src="k.png" alt="Kari"');
  });
});

describe('Progress and Spinner', () => {
  it('is a determinate progressbar with aria-valuenow, or indeterminate without', () => {
    const s = html(<Progress label="Upload" value={3} max={4} />);
    expect(s).toContain('role="progressbar" aria-label="Upload" aria-valuemin="0" aria-valuemax="4" aria-valuenow="3"');
    expect(s).toContain('inline-size:75%');
    expect(html(<Progress label="Sync" />)).not.toContain('aria-valuenow');
  });
  it('spins quietly as decoration, or as a status with a label', () => {
    expect(html(<Spinner />)).toContain('aria-hidden="true"');
    expect(html(<Spinner label="Loading" />)).toContain('role="status" aria-label="Loading"');
  });
});
