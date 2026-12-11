import { RecurrenceFrequency } from '@prisma/client';

const MONTH_NAMES_SHORT = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
];

function getIsoWeekInfo(date: Date): { year: number; week: number } {
  const temp = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()),
  );
  const dayNum = temp.getUTCDay() || 7;
  temp.setUTCDate(temp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(temp.getUTCFullYear(), 0, 1));
  const week = Math.ceil(
    ((temp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7,
  );
  return { year: temp.getUTCFullYear(), week };
}

export function getPeriodKey(
  frequency: RecurrenceFrequency,
  date: Date = new Date(),
): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');

  switch (frequency) {
    case RecurrenceFrequency.MENSUAL:
      return `${year}-${month}`;
    case RecurrenceFrequency.QUINCENAL: {
      const half = date.getDate() <= 15 ? 'Q1' : 'Q2';
      return `${year}-${month}-${half}`;
    }
    case RecurrenceFrequency.SEMANAL: {
      const iso = getIsoWeekInfo(date);
      return `${iso.year}-W${String(iso.week).padStart(2, '0')}`;
    }
    case RecurrenceFrequency.ANUAL:
      return `${year}`;
  }
}

export function getNextPeriodLabel(
  frequency: RecurrenceFrequency,
  date: Date = new Date(),
): string {
  switch (frequency) {
    case RecurrenceFrequency.MENSUAL: {
      const next = new Date(date.getFullYear(), date.getMonth() + 1, 1);
      return `${MONTH_NAMES_SHORT[next.getMonth()]} ${next.getFullYear()}`;
    }
    case RecurrenceFrequency.QUINCENAL: {
      if (date.getDate() <= 15) {
        return `2da Quincena ${MONTH_NAMES_SHORT[date.getMonth()]} ${date.getFullYear()}`;
      }
      const next = new Date(date.getFullYear(), date.getMonth() + 1, 1);
      return `1ra Quincena ${MONTH_NAMES_SHORT[next.getMonth()]} ${next.getFullYear()}`;
    }
    case RecurrenceFrequency.SEMANAL: {
      const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 7);
      const iso = getIsoWeekInfo(next);
      return `Semana ${String(iso.week).padStart(2, '0')} (${iso.year})`;
    }
    case RecurrenceFrequency.ANUAL:
      return `Año ${date.getFullYear() + 1}`;
  }
}

export function stepBackPeriodDate(
  frequency: RecurrenceFrequency,
  date: Date,
): Date {
  switch (frequency) {
    case RecurrenceFrequency.MENSUAL:
      return new Date(date.getFullYear(), date.getMonth() - 1, 15);
    case RecurrenceFrequency.QUINCENAL:
      if (date.getDate() > 15) {
        return new Date(date.getFullYear(), date.getMonth(), 10);
      }
      return new Date(date.getFullYear(), date.getMonth() - 1, 20);
    case RecurrenceFrequency.SEMANAL:
      return new Date(date.getFullYear(), date.getMonth(), date.getDate() - 7);
    case RecurrenceFrequency.ANUAL:
      return new Date(date.getFullYear() - 1, 5, 15);
  }
}

export function getPreviousPeriodKeys(
  frequency: RecurrenceFrequency,
  referenceDate: Date,
  createdAt: Date,
  maxCount = 3,
): string[] {
  const currentKey = getPeriodKey(frequency, referenceDate);
  const createdKey = getPeriodKey(frequency, createdAt);
  const keys: string[] = [];

  let cursor = new Date(referenceDate);
  for (let i = 0; i < maxCount + 2 && keys.length < maxCount; i++) {
    cursor = stepBackPeriodDate(frequency, cursor);
    const key = getPeriodKey(frequency, cursor);
    if (key === currentKey || keys.includes(key)) {
      continue;
    }
    if (key < createdKey) {
      break;
    }
    keys.push(key);
  }

  return keys;
}
