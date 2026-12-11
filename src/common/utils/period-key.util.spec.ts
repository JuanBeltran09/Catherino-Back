import { RecurrenceFrequency } from '@prisma/client';
import {
  getNextPeriodLabel,
  getPeriodKey,
  getPreviousPeriodKeys,
} from './period-key.util';

describe('period-key.util', () => {
  it('generates YYYY-MM for MENSUAL and advances label to next month', () => {
    const dec = new Date(2026, 11, 15);
    expect(getPeriodKey(RecurrenceFrequency.MENSUAL, dec)).toBe('2026-12');
    expect(getNextPeriodLabel(RecurrenceFrequency.MENSUAL, dec)).toBe('Ene 2027');
  });

  it('generates Q1/Q2 for QUINCENAL', () => {
    const firstHalf = new Date(2026, 11, 10);
    const secondHalf = new Date(2026, 11, 20);
    expect(getPeriodKey(RecurrenceFrequency.QUINCENAL, firstHalf)).toBe('2026-12-Q1');
    expect(getPeriodKey(RecurrenceFrequency.QUINCENAL, secondHalf)).toBe('2026-12-Q2');
    expect(getNextPeriodLabel(RecurrenceFrequency.QUINCENAL, firstHalf)).toBe(
      '2da Quincena Dic 2026',
    );
  });

  it('generates ISO week for SEMANAL and year for ANUAL', () => {
    const date = new Date(2026, 11, 11);
    expect(getPeriodKey(RecurrenceFrequency.SEMANAL, date)).toMatch(/^2026-W\d{2}$/);
    expect(getPeriodKey(RecurrenceFrequency.ANUAL, date)).toBe('2026');
  });

  it('computes previous unpaid period keys since createdAt', () => {
    const ref = new Date(2026, 11, 11);
    const createdAt = new Date(2026, 9, 5); // Oct 2026
    expect(
      getPreviousPeriodKeys(RecurrenceFrequency.MENSUAL, ref, createdAt, 3),
    ).toEqual(['2026-11', '2026-10']);
  });
});
