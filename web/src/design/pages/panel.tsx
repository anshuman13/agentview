import { useState } from 'react';
import { Button, Panel, SearchBox } from '../../ui';
import { Story } from '../parts';

export default function PanelDemo() {
  const [q, setQ] = useState('');
  return (
    <>
      <Panel title="Title" action={<Button size="sm" variant="plain">Action</Button>}>Padding md</Panel>
      <Panel padding="sm" title="Title">Padding sm</Panel>
      <Panel>No title</Panel>
      <Panel padding="sm">No title, padding sm</Panel>
      <Story label="SearchBox"><SearchBox value={q} onChange={setQ} label="Search tasks" /></Story>
    </>
  );
}
