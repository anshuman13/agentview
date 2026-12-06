import { describe, expect, it } from 'bun:test';
import STAT from '../../../../shared/fixtures/stat-change.json';
import METER from '../../../../shared/fixtures/meter-state.json';
import { METER_NEAR, meterState, statChange, type StatTone } from './rules';

describe('statChange', () => {
  for (const c of STAT.cases)
    it(`${c.value} from ${c.base}`, () =>
      expect(statChange(c.value, c.base)).toEqual({ text: c.text, tone: c.tone as StatTone }));
});

describe('meterState', () => {
  it('uses the fixture threshold', () => expect(METER_NEAR).toBe(METER.near));
  for (const c of METER.cases)
    it(`${c.value} of ${c.limit}`, () => {
      const m = meterState(c.value, c.limit);
      expect(m.state).toBe(c.state as typeof m.state);
      expect(m.fraction).toBeCloseTo(c.fraction, 6);
    });
});
