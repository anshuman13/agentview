import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'bun:test';
import { Checkbox, FieldFrame, Radio, RadioGroup, Select, Switch, TextField } from './Forms';

const html = renderToStaticMarkup;
const attr = (s: string, name: string) => s.match(new RegExp(`${name}="([^"]*)"`))?.[1];
const idOf = (s: string, text: string) => s.match(new RegExp(`<[^>]*\\bid="([^"]+)"[^>]*>${text}<`))?.[1];

describe('TextField', () => {
  it('labels the input', () => {
    const s = html(<TextField label="Title" defaultValue="x" />);
    expect(attr(s.split('<input')[1], 'id')).toBe(attr(s, 'for'));
    expect(s).not.toContain('aria-invalid');
    expect(s).not.toContain('aria-describedby');
  });

  it('wires the hint, and the error instead of it, through aria-describedby', () => {
    const hinted = html(<TextField label="Name" hint="As on the invoice" />);
    expect(attr(hinted.split('<input')[1], 'aria-describedby')).toBe(idOf(hinted, 'As on the invoice'));
    const bad = html(<TextField label="Name" hint="As on the invoice" error="Name is required" />);
    const input = bad.split('<input')[1];
    expect(input).toContain('aria-invalid="true"');
    expect(attr(input, 'aria-describedby')).toBe(idOf(bad, 'Name is required'));
    expect(bad).not.toContain('As on the invoice');
    expect(html(<TextField invalid />)).toContain('aria-invalid="true"');
  });

  it('renders a textarea when multiline, and the disabled and read-only states', () => {
    const s = html(<TextField multiline rows={4} placeholder="Notes" />);
    expect(s).toContain('<textarea');
    expect(s).toContain('rows="4"');
    expect(html(<TextField disabled />)).toContain('disabled=""');
    expect(html(<TextField readOnly value="v" />)).toContain('readOnly=""');
  });
});

describe('Select', () => {
  it('renders a native select with options and ARIA', () => {
    const s = html(
      <Select
        label="Repeat"
        error="Pick one"
        options={[
          { value: 'd', label: 'Daily' },
          { value: 'w', label: 'Weekly', disabled: true },
        ]}
      />,
    );
    expect(s).toContain('<option value="d">Daily</option>');
    expect(s).toContain('<option value="w" disabled="">Weekly</option>');
    const sel = s.split('<select')[1];
    expect(sel).toContain('aria-invalid="true"');
    expect(attr(sel, 'aria-describedby')).toBe(idOf(s, 'Pick one'));
  });
});

describe('Checkbox, Switch and Radio', () => {
  it('renders a labelled native checkbox', () => {
    const s = html(<Checkbox label="Remember me" defaultChecked />);
    expect(s).toContain('type="checkbox"');
    expect(s).toContain('Remember me');
    expect(s).not.toContain('role=');
    expect(html(<Checkbox error="Needed" />)).toContain('aria-invalid="true"');
  });

  it('marks a Switch with role="switch" and aria-checked', () => {
    const on = html(<Switch label="Autopilot" checked onChange={() => {}} />);
    expect(on).toContain('role="switch"');
    expect(on).toContain('aria-checked="true"');
    expect(html(<Switch label="Off" />)).toContain('aria-checked="false"');
    expect(html(<Switch size="sm" defaultChecked />)).toContain('aria-checked="true"');
  });

  it('renders a Radio', () => {
    expect(html(<Radio name="n" value="a" label="A" />)).toContain('type="radio"');
  });
});

describe('RadioGroup', () => {
  const options = [
    { value: 'day', label: 'Day' },
    { value: 'week', label: 'Week', hint: 'Mon to Sun' },
  ];

  it('is a labelled radiogroup of native radios sharing a name', () => {
    const s = html(<RadioGroup label="Range" name="range" value="week" options={options} onChange={() => {}} />);
    expect(s).toContain('role="radiogroup"');
    expect(attr(s.split('role="radiogroup"')[1], 'aria-labelledby')).toBe(idOf(s, 'Range'));
    expect(s.match(/type="radio"/g)).toHaveLength(2);
    expect(s.match(/name="range"/g)).toHaveLength(2);
    const input = (v: string) => s.split('<input').find((i) => i.includes(`value="${v}"`))!;
    expect(input('week')).toContain('checked=""');
    expect(input('day')).not.toContain('checked');
    expect(s).toContain('Mon to Sun');
  });

  it('marks the group invalid and disabled', () => {
    const s = html(<RadioGroup name="r" error="Pick one" disabled options={options} />);
    const group = s.split('role="radiogroup"')[1].split('>')[0];
    expect(group).toContain('aria-invalid="true"');
    expect(group).toContain('aria-disabled="true"');
    expect(attr(group, 'aria-describedby')).toBe(idOf(s, 'Pick one'));
  });
});

describe('FieldFrame', () => {
  it('shows the error instead of the hint', () => {
    const s = html(
      <FieldFrame label="L" hint="h" controlId="c">
        <input id="c" />
      </FieldFrame>,
    );
    expect(s).toContain('for="c"');
    expect(s).toContain('>h<');
    const bad = html(<FieldFrame hint="h" error="e" errorId="x" />);
    expect(idOf(bad, 'e')).toBe('x');
    expect(bad).not.toContain('>h<');
  });
});

describe('bare controls', () => {
  it('render the control alone, without a field frame', () => {
    expect(html(<TextField bare aria-label="Note" />)).toStartWith('<input');
    expect(html(<TextField bare multiline rows={2} />)).toStartWith('<textarea');
    expect(html(<TextField bare invalid />)).toContain('aria-invalid="true"');
    const s = html(<Select bare aria-label="Goal" options={[{ value: 'a', label: 'A' }]} />);
    expect(s).toStartWith('<select');
    expect(s).toContain('<option value="a">A</option>');
  });
});
