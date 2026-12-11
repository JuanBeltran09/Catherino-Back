import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentMethod } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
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
import { DateRangeQueryDto } from '../../common/dto/date-range.dto';

export class SaleItemInputDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  productVariantId: string;

  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity: number;

  @ApiProperty({ example: 80000 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unitSalePrice: number;
}

export class CreateSaleDto {
  @ApiProperty({ enum: DIRECT_PAYMENT_METHODS })
  @IsIn(DIRECT_PAYMENT_METHODS, {
    message: 'El método de pago debe ser EFECTIVO, TARJETA o NEQUI.',
  })
  paymentMethod: DirectPaymentMethod;

  @ApiPropertyOptional({ example: 'Nequi Sebas' })
  @IsOptional()
  @IsString()
  nequiAccount?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  saleDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiProperty({ type: [SaleItemInputDto] })
  @IsArray()
  @ArrayMinSize(1, { message: 'Debes agregar al menos un producto a la venta.' })
  @ValidateNested({ each: true })
  @Type(() => SaleItemInputDto)
  items: SaleItemInputDto[];
}

export class SalesFilterQueryDto extends DateRangeQueryDto {
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  @IsOptional()
  @IsString()
  nequiAccount?: string;

  @IsOptional()
  @IsString()
  includeCancelled?: string;
}
