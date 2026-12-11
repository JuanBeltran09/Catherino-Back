import { IsIn, IsOptional, IsString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export const DATE_RANGE_PERIODS = ['day', 'month', 'year', 'custom'] as const;
export type DateRangePeriod = (typeof DATE_RANGE_PERIODS)[number];

export class DateRangeQueryDto {
  @ApiPropertyOptional({ enum: DATE_RANGE_PERIODS, default: 'month' })
  @IsOptional()
  @IsIn(DATE_RANGE_PERIODS)
  period?: DateRangePeriod;

  @ApiPropertyOptional({ description: 'Fecha de referencia YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  date?: string;

  @ApiPropertyOptional({ description: 'Fecha inicio YYYY-MM-DD (para period=custom)' })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({ description: 'Fecha fin YYYY-MM-DD (para period=custom)' })
  @IsOptional()
  @IsString()
  endDate?: string;
}
