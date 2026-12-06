import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'bun:test';
import { Checkbox, FieldFrame, Radio, RadioGroup, Select, Switch, TextField } from './Forms';

const html = renderToStaticMarkup;
const attr = (s: string, name: string) => s.match(new RegExp(`${name}="([^"]*)"`))?.[1];

describe('TextField', () => {
  it('labels the input and sets the size class', () => {
    const s = html(<TextField label="Title" defaultValue="x" />);
    expect(s).toMatch(/<label class="ui-field-label"[^>]*for="([^"]+)"/);
    expect(attr(s.split('<input')[1], 'id')).toBe(attr(s, 'for'));
    expect(s).toContain('class="ui-control ui-textfield ui-size-md ui-text"');
    for (const size of ['sm', 'lg'] as const)
      expect(html(<TextField size={size} />)).toContain(`ui-textfield ui-size-${size}`);
    expect(s).not.toContain('aria-invalid');
    expect(s).not.toContain('aria-describedby');
  });

  it('wires the hint, and the error instead of it, through aria-describedby', () => {
    const hinted = html(<TextField label="Name" hint="As on the invoice" />);
    expect(hinted).toContain('class="ui-field-hint"');
    expect(attr(hinted.split('<input')[1], 'aria-describedby')).toBe(attr(hinted.split('ui-field-hint"')[1], 'id'));
    const bad = html(<TextField label="Name" hint="As on the invoice" error="Name is required" />);
    const input = bad.split('<input')[1];
    expect(input).toContain('aria-invalid="true"');
    expect(attr(input, 'aria-describedby')).toBe(attr(bad.split('class="ui-field-error"')[1], 'id'));
    expect(bad).not.toContain('ui-field-hint');
    expect(bad).toContain('ui-field ui-field-invalid');
    expect(html(<TextField invalid />)).toContain('aria-invalid="true"');
  });

  it('renders a textarea when multiline, and the disabled and read-only states', () => {
    const s = html(<TextField multiline rows={4} placeholder="Notes" />);
    expect(s).toContain('<textarea');
    expect(s).toContain('rows="4"');
    expect(s).toContain('ui-textfield-multi');
    expect(html(<TextField disabled />)).toContain('ui-field-disabled');
    expect(html(<TextField disabled />)).toContain('disabled=""');
    expect(html(<TextField readOnly value="v" />)).toContain('readOnly=""');
  });
});

describe('Select', () => {
  it('renders a native select with options, size, chevron and ARIA', () => {
    const s = html(
      <Select
        label="Repeat"
        size="sm"
        error="Pick one"
        options={[
          { value: 'd', label: 'Daily' },
          { value: 'w', label: 'Weekly', disabled: true },
        ]}
      />,
    );
    expect(s).toContain('class="ui-select ui-size-sm"');
    expect(s).toContain('<option value="d">Daily</option>');
    expect(s).toContain('<option value="w" disabled="">Weekly</option>');
    expect(s).toContain('codicon-chevron-down');
    const sel = s.split('<select')[1];
    expect(sel).toContain('aria-invalid="true"');
    expect(attr(sel, 'aria-describedby')).toBe(attr(s.split('class="ui-field-error"')[1], 'id'));
    for (const size of ['md', 'lg'] as const)
      expect(
        html(
          <Select size={size}>
            <option>a</option>
          </Select>,
        ),
      ).toContain(`ui-select ui-size-${size}`);
  });
});

describe('Checkbox, Switch and Radio', () => {
  it('renders a labelled checkbox in each size', () => {
    const s = html(<Checkbox label="Remember me" defaultChecked />);
    expect(s).toContain('class="ui-choice ui-choice-checkbox ui-size-md"');
    expect(s).toContain('type="checkbox"');
    expect(s).toContain('<span class="ui-choice-label">Remember me</span>');
    expect(s).not.toContain('role=');
    expect(html(<Checkbox size="sm" />)).toContain('ui-size-sm');
    expect(html(<Checkbox error="Needed" />)).toContain('aria-invalid="true"');
  });

  it('marks a Switch with role="switch" and aria-checked', () => {
    const on = html(<Switch label="Autopilot" checked onChange={() => {}} />);
    expect(on).toContain('role="switch"');
    expect(on).toContain('aria-checked="true"');
    expect(on).toContain('ui-choice-switch ui-size-md');
    expect(html(<Switch label="Off" />)).toContain('aria-checked="false"');
    expect(html(<Switch size="sm" defaultChecked />)).toContain('aria-checked="true"');
    expect(html(<Switch disabled />)).toContain('ui-field-disabled');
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
    expect(attr(s.split('role="radiogroup"')[1], 'aria-labelledby')).toBe(
      attr(s.split('<span class="ui-field-label"')[1], 'id'),
    );
    expect(s.match(/type="radio"/g)).toHaveLength(2);
    expect(s.match(/name="range"/g)).toHaveLength(2);
    const input = (v: string) => s.split('<input').find((i) => i.includes(`value="${v}"`))!;
    expect(input('week')).toContain('checked=""');
    expect(input('day')).not.toContain('checked');
    expect(s).toContain('Mon to Sun');
  });

  it('carries size, inline, invalid and disabled', () => {
    const s = html(<RadioGroup name="r" size="sm" inline error="Pick one" disabled options={options} />);
    expect(s).toContain('ui-radiogroup ui-radiogroup-inline');
    expect(s).toContain('ui-choice-radio ui-size-sm');
    const group = s.split('role="radiogroup"')[1].split('>')[0];
    expect(group).toContain('aria-invalid="true"');
    expect(group).toContain('aria-disabled="true"');
    expect(attr(group, 'aria-describedby')).toBe(attr(s.split('class="ui-field-error"')[1], 'id'));
  });
});

describe('FieldFrame', () => {
  it('shows the error instead of the hint', () => {
    expect(
      html(
        <FieldFrame label="L" hint="h" controlId="c">
          <input id="c" />
        </FieldFrame>,
      ),
    ).toBe(
      '<div class="ui-field"><label class="ui-field-label" for="c">L</label><input id="c"/><p class="ui-field-hint">h</p></div>',
    );
    expect(html(<FieldFrame hint="h" error="e" errorId="x" />)).toBe(
      '<div class="ui-field ui-field-invalid"><p class="ui-field-error" id="x">e</p></div>',
    );
  });
});

describe('bare controls', () => {
  it('render the control alone with the feature class', () => {
    const t = html(<TextField bare className="note" aria-label="Note" />);
    expect(t.startsWith('<input')).toBe(true);
    expect(t).toContain('class="ui-control-bare note"');
    expect(html(<TextField bare multiline rows={2} className="n" />)).toMatch(
      /^<textarea[^>]*class="ui-control-bare n"[^>]*rows="2"/,
    );
    expect(html(<TextField bare invalid />)).toContain('aria-invalid="true"');
    const s = html(<Select bare className="chip" aria-label="Goal" options={[{ value: 'a', label: 'A' }]} />);
    expect(s).toMatch(/^<select[^>]*class="ui-control-bare chip"/);
    expect(s).toContain('<option value="a">A</option>');
  });
});
