import { expect, it } from 'bun:test';
import STAT from '../../../../shared/fixtures/stat-change.json';
import METER from '../../../../shared/fixtures/meter-state.json';
import { METER_NEAR, meterState, statChange, type StatTone } from './rules';

it('statChange follows the shared cases', () => {
  for (const c of STAT.cases)
    expect([c.value, c.base, statChange(c.value, c.base)]).toEqual([
      c.value,
      c.base,
      { text: c.text, tone: c.tone as StatTone },
    ]);
});

it('meterState follows the shared cases and threshold', () => {
  expect(METER_NEAR).toBe(METER.near);
  for (const c of METER.cases) {
    const m = meterState(c.value, c.limit);
    expect([c.value, c.limit, m.state]).toEqual([c.value, c.limit, c.state as typeof m.state]);
    expect(m.fraction).toBeCloseTo(c.fraction, 6);
  }
});
