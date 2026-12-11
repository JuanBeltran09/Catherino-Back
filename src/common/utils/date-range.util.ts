import { BadRequestException } from '@nestjs/common';
import { DateRangePeriod } from '../dto/date-range.dto';

export interface ResolvedDateRange {
  start: Date;
  end: Date;
}

function parseLocalDate(dateStr: string): Date {
  const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (isoDateMatch) {
    const year = Number(isoDateMatch[1]);
    const month = Number(isoDateMatch[2]) - 1;
    const day = Number(isoDateMatch[3]);
    return new Date(year, month, day, 0, 0, 0, 0);
  }
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(`Fecha inválida: ${dateStr}`);
  }
  return parsed;
}

export function resolveDateRange(options?: {
  period?: DateRangePeriod;
  date?: string;
  startDate?: string;
  endDate?: string;
}): ResolvedDateRange {
  const period: DateRangePeriod = options?.period ?? 'month';
  const ref = options?.date ? parseLocalDate(options.date) : new Date();

  if (period === 'custom') {
    if (!options?.startDate || !options?.endDate) {
      throw new BadRequestException(
        'Para rango personalizado debes enviar startDate y endDate.',
      );
    }
    const start = parseLocalDate(options.startDate);
    start.setHours(0, 0, 0, 0);
    const end = parseLocalDate(options.endDate);
    end.setHours(23, 59, 59, 999);
    if (start > end) {
      throw new BadRequestException(
        'La fecha inicial no puede ser mayor que la fecha final.',
      );
    }
    return { start, end };
  }

  if (period === 'day') {
    const start = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate(), 0, 0, 0, 0);
    const end = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate(), 23, 59, 59, 999);
    return { start, end };
  }

  if (period === 'year') {
    const start = new Date(ref.getFullYear(), 0, 1, 0, 0, 0, 0);
    const end = new Date(ref.getFullYear(), 11, 31, 23, 59, 59, 999);
    return { start, end };
  }

  // Default: month
  const start = new Date(ref.getFullYear(), ref.getMonth(), 1, 0, 0, 0, 0);
  const end = new Date(ref.getFullYear(), ref.getMonth() + 1, 0, 23, 59, 59, 999);
  return { start, end };
}
