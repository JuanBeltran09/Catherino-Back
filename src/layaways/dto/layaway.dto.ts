import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { LayawayStatus, PaymentMethod } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  DIRECT_PAYMENT_METHODS,
  DirectPaymentMethod,
} from '../../common/constants/payment-method';

export class LayawayItemInputDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  productVariantId: string;

  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity: number;

  @ApiProperty({ example: 90000 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  agreedUnitPrice: number;
}

export class LayawayPaymentSplitDto {
  @ApiProperty({ example: 20000 })
  @Type(() => Number)
  @IsNumber()
  @Min(1, { message: 'Cada parte del abono mixto debe ser mayor a cero.' })
  amount: number;

  @ApiProperty({ enum: DIRECT_PAYMENT_METHODS })
  @IsIn(DIRECT_PAYMENT_METHODS)
  paymentMethod: DirectPaymentMethod;

  @ApiPropertyOptional({ example: 'Nequi Sebas' })
  @IsOptional()
  @IsString()
  nequiAccount?: string;
}

export class CreateLayawayDto {
  @ApiProperty({ example: 'Carlos Gómez' })
  @IsString()
  @IsNotEmpty({ message: 'El nombre del cliente es obligatorio.' })
  customerName: string;

  @ApiPropertyOptional({ example: '3109876543' })
  @IsOptional()
  @IsString()
  customerPhone?: string;

  @ApiPropertyOptional({ example: 30000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  initialPayment?: number;

  @ApiPropertyOptional({ enum: PaymentMethod })
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  @ApiPropertyOptional({ example: 'Nequi Sebas' })
  @IsOptional()
  @IsString()
  nequiAccount?: string;

  @ApiPropertyOptional({ type: [LayawayPaymentSplitDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LayawayPaymentSplitDto)
  initialPayments?: LayawayPaymentSplitDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiProperty({ type: [LayawayItemInputDto] })
  @IsArray()
  @ArrayMinSize(1, { message: 'Debes apartar al menos una prenda.' })
  @ValidateNested({ each: true })
  @Type(() => LayawayItemInputDto)
  items: LayawayItemInputDto[];
}

export class AddLayawayPaymentDto {
  @ApiProperty({ example: 20000 })
  @Type(() => Number)
  @IsNumber()
  @Min(1, { message: 'El abono debe ser mayor a cero.' })
  amount: number;

  @ApiProperty({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  paymentMethod: PaymentMethod;

  @ApiPropertyOptional({ example: 'Nequi Flor' })
  @IsOptional()
  @IsString()
  nequiAccount?: string;

  @ApiPropertyOptional({ type: [LayawayPaymentSplitDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LayawayPaymentSplitDto)
  payments?: LayawayPaymentSplitDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  paidAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class CompleteLayawayDto {
  @ApiPropertyOptional({ type: AddLayawayPaymentDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AddLayawayPaymentDto)
  finalPayment?: AddLayawayPaymentDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class CancelLayawayDto {
  @ApiProperty({
    description: 'Indica si se devolvió el dinero abonado al cliente',
  })
  @IsBoolean()
  refunded: boolean;

  @ApiPropertyOptional({ enum: DIRECT_PAYMENT_METHODS })
  @IsOptional()
  @IsIn(DIRECT_PAYMENT_METHODS)
  refundMethod?: DirectPaymentMethod;

  @ApiPropertyOptional({ example: 'Nequi Sebas' })
  @IsOptional()
  @IsString()
  refundNequiAccount?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class LayawayFilterQueryDto {
  @IsOptional()
  @IsEnum(LayawayStatus)
  status?: LayawayStatus;

  @IsOptional()
  @IsString()
  search?: string;
}
