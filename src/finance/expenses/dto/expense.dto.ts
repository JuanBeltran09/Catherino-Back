import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RecurrenceFrequency } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import {
  DIRECT_PAYMENT_METHODS,
  DirectPaymentMethod,
} from '../../../common/constants/payment-method';
import { DateRangeQueryDto } from '../../../common/dto/date-range.dto';

export class CreateExpenseDto {
  @ApiProperty({ example: 'Refrigerios equipo' })
  @IsString()
  @IsNotEmpty({ message: 'El concepto del gasto es obligatorio.' })
  concept: string;

  @ApiProperty({ example: 'Refrigerios' })
  @IsString()
  @IsNotEmpty({ message: 'La categoría es obligatoria.' })
  category: string;

  @ApiProperty({ example: 25000 })
  @Type(() => Number)
  @IsNumber()
  @Min(1, { message: 'El monto debe ser mayor a cero.' })
  amount: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiProperty({ enum: DIRECT_PAYMENT_METHODS })
  @IsIn(DIRECT_PAYMENT_METHODS)
  paymentMethod: DirectPaymentMethod;

  @ApiPropertyOptional({ example: 'Nequi Sebas' })
  @IsOptional()
  @IsString()
  nequiAccount?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class ExpenseFilterQueryDto extends DateRangeQueryDto {
  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsIn(DIRECT_PAYMENT_METHODS)
  paymentMethod?: DirectPaymentMethod;
}

export class CreateRecurringTemplateDto {
  @ApiProperty({ example: 'Recibo de Luz' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'Servicios Públicos' })
  @IsString()
  @IsNotEmpty()
  category: string;

  @ApiProperty({ example: 180000 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  estimatedAmount: number;

  @ApiProperty({ enum: RecurrenceFrequency, default: RecurrenceFrequency.MENSUAL })
  @IsEnum(RecurrenceFrequency)
  frequency: RecurrenceFrequency;

  @ApiPropertyOptional({ example: 15 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(31)
  dueDay?: number;
}

export class UpdateRecurringTemplateDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  category?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  estimatedAmount?: number;

  @IsOptional()
  @IsEnum(RecurrenceFrequency)
  frequency?: RecurrenceFrequency;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(31)
  dueDay?: number | null;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class PayRecurringExpenseDto {
  @ApiProperty({ example: 195000 })
  @Type(() => Number)
  @IsNumber()
  @Min(1, { message: 'El monto pagado debe ser mayor a cero.' })
  amount: number;

  @ApiProperty({ enum: DIRECT_PAYMENT_METHODS })
  @IsIn(DIRECT_PAYMENT_METHODS)
  paymentMethod: DirectPaymentMethod;

  @ApiPropertyOptional({ example: 'Nequi Flor' })
  @IsOptional()
  @IsString()
  nequiAccount?: string;

  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Período a pagar; si se omite se calcula automáticamente para hoy',
  })
  @IsOptional()
  @IsString()
  periodKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  updateEstimatedAmount?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class RecurringQueryDto {
  @IsOptional()
  @IsString()
  periodKey?: string;

  @IsOptional()
  @IsString()
  referenceDate?: string;

  @IsOptional()
  @IsString()
  includeInactive?: string;
}
