import { Avatar, Inline, Table, type TableColumn } from '../../ui';
import { Story } from '../parts';

const noop = () => {
  // The story only shows the component; the event has nothing to do here.
};

type Cost = { month: string; rent: number; food: number; total: number };
const ROWS: Cost[] = [
  { month: 'October', rent: 14500, food: 5210, total: 19710 },
  { month: 'November', rent: 14500, food: 4980, total: 19480 },
  { month: 'December', rent: 14500, food: 6120, total: 20620 },
];
const kr = (n: number) => n.toLocaleString('nb-NO');
const COLUMNS: TableColumn<Cost>[] = [
  { key: 'month', header: 'Month' },
  { key: 'rent', header: 'Rent', align: 'end', width: 'fit', render: (r) => kr(r.rent) },
  { key: 'food', header: 'Food', align: 'end', width: 'fit', render: (r) => kr(r.food) },
  { key: 'total', header: 'Total', align: 'end', width: 'fit', render: (r) => kr(r.total) },
];
type Person = { name: string; role: string };
const PEOPLE: TableColumn<Person>[] = [
  {
    key: 'name',
    header: 'Name',
    render: (r) => (
      <Inline gap="8">
        <Avatar name={r.name} size="sm" />
        {r.name}
      </Inline>
    ),
  },
  { key: 'role', header: 'Role' },
];

export default function TableDemo() {
  return (
    <>
      <Story label="md">
        <Table label="Costs per month" columns={COLUMNS} rows={ROWS} rowKey={(r) => r.month} />
      </Story>
      <Story label="sm">
        <Table size="sm" label="Costs per month" columns={COLUMNS} rows={ROWS} rowKey={(r) => r.month} />
      </Story>
      <Story label="pressable">
        <Table
          label="People"
          columns={PEOPLE}
          rows={[
            { name: 'Kari Nordmann', role: 'Lead' },
            { name: 'Ola Hansen', role: 'Design' },
          ]}
          onRow={noop}
        />
      </Story>
      <Story label="empty">
        <Table label="Costs per month" columns={COLUMNS} rows={[]} empty="No costs yet" />
      </Story>
    </>
  );
}
