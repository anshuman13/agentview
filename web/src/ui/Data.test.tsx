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
    expect(s).toContain('class="ui-tabs ui-tabs-line ui-tabs-md"');
    expect(s).toContain('role="tablist" aria-label="Tasks"');
    expect(s.match(/role="tab"/g)).toHaveLength(2);
    expect(s).toContain(
      `id="${tabId('t', 'open')}" data-tab="open" role="tab" aria-selected="false" aria-controls="${tabPanelId('t', 'open')}" tabindex="-1"`,
    );
    expect(s).toContain(
      `aria-selected="true" aria-controls="${tabPanelId('t', 'done')}" tabindex="0" class="ui-tab on"`,
    );
    expect(s).toContain('class="ui-tab-close" tabindex="-1" aria-label="Close done"');
  });

  it('has the bar variant, sizes, a trailing slot and a tooltip for titles', () => {
    const s = html(
      <Tabs
        variant="bar"
        size="sm"
        label="Editor"
        items={[{ id: 'x', label: null, title: 'Explorer', icon: <i /> }]}
        value={null}
        onChange={() => {}}
        trailing={<b>tool</b>}
      />,
    );
    expect(s).toContain('ui-tabs-bar ui-tabs-sm');
    expect(s).toContain('aria-label="Explorer" tabindex="0"');
    expect(s).toContain('role="tooltip"');
    expect(s).toContain('<div class="ui-tabs-trailing"><b>tool</b></div>');
  });

  it('labels its panel by the tab', () => {
    expect(
      html(
        <TabPanel tabs="t" id="open">
          x
        </TabPanel>,
      ),
    ).toBe(
      `<div role="tabpanel" id="${tabPanelId('t', 'open')}" aria-labelledby="${tabId('t', 'open')}" class="ui-tabpanel">x</div>`,
    );
  });
});

describe('Table', () => {
  const columns = [
    { key: 'name', header: 'Name' },
    { key: 'sum', header: 'Sum', align: 'end' as const, width: 'fit' as const },
  ];
  it('renders a header row and cells with alignment and width classes', () => {
    const s = html(<Table label="Costs" columns={columns} rows={[{ name: 'Rent', sum: 100 }]} />);
    expect(s).toContain('<div class="ui-table-wrap"><table class="ui-table ui-table-md" aria-label="Costs">');
    expect(s).toContain('<th scope="col" class="ui-align-end ui-col-fit">Sum</th>');
    expect(s).toContain('<td class="ui-align-end">100</td>');
  });
  it('has sm, pressable rows and an empty cell', () => {
    const s = html(<Table size="sm" columns={columns} rows={[]} onRow={() => {}} empty="No costs" />);
    expect(s).toContain('ui-table ui-table-sm ui-table-press');
    expect(s).toContain('<td class="ui-table-empty" colSpan="2">No costs</td>');
  });
});

describe('Avatar', () => {
  it('shows initials on the name hue, or the picture', () => {
    expect(initials('Kari Nordmann')).toBe('KN');
    expect(initials('ola')).toBe('OL');
    const s = html(<Avatar name="Kari Nordmann" size="lg" />);
    expect(s).toContain('class="ui-avatar ui-avatar-lg" role="img" aria-label="Kari Nordmann"');
    expect(s).toContain('--h:var(--hue-');
    expect(html(<Avatar name="Kari" src="k.png" size="sm" />)).toContain(
      '<img class="ui-avatar ui-avatar-sm" src="k.png" alt="Kari"/>',
    );
  });
});

describe('Progress and Spinner', () => {
  it('is a determinate progressbar with aria-valuenow, or indeterminate without', () => {
    const s = html(<Progress label="Upload" value={3} max={4} size="sm" tone="ok" />);
    expect(s).toContain(
      'class="ui-progress ui-progress-sm ui-progress-ok" role="progressbar" aria-label="Upload" aria-valuemin="0" aria-valuemax="4" aria-valuenow="3"',
    );
    expect(s).toContain('inline-size:75%');
    const i = html(<Progress label="Sync" />);
    expect(i).toContain('ui-progress-indeterminate');
    expect(i).not.toContain('aria-valuenow');
  });
  it('spins quietly as decoration, or as a status with a label', () => {
    expect(html(<Spinner size="sm" />)).toStartWith('<span class="ui-spinner ui-spinner-sm" aria-hidden="true">');
    expect(html(<Spinner label="Loading" />)).toStartWith(
      '<span class="ui-spinner ui-spinner-md" role="status" aria-label="Loading">',
    );
  });
});
