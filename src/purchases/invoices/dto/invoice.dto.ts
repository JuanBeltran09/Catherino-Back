import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InvoiceStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class InvoiceSizeQuantityDto {
  @ApiProperty({ example: 'M' })
  @IsString()
  @IsNotEmpty()
  size: string;

  @ApiProperty({ example: 5 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity: number;
}

export class InvoiceNewProductDto {
  @ApiPropertyOptional({ example: 'CAM-105' })
  @IsOptional()
  @IsString()
  code?: string;

  @ApiProperty({ example: 'Camisa Lino Slim' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  categoryId: string;

  @ApiPropertyOptional({ example: 'Azul Marino' })
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ example: 70000 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  minSalePrice: number;

  @ApiProperty({ example: 90000 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  salePrice: number;
}

export class InvoiceItemInputDto {
  @ApiPropertyOptional({ description: 'ID de producto existente' })
  @IsOptional()
  @IsString()
  productId?: string;

  @ApiPropertyOptional({ type: InvoiceNewProductDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => InvoiceNewProductDto)
  newProduct?: InvoiceNewProductDto;

  @ApiProperty({ example: 45000 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unitCost: number;

  @ApiPropertyOptional({ example: 65000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  minSalePrice?: number;

  @ApiPropertyOptional({ example: 85000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  salePrice?: number;

  @ApiProperty({ type: [InvoiceSizeQuantityDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => InvoiceSizeQuantityDto)
  sizes: InvoiceSizeQuantityDto[];
}

export class CreateInvoiceDto {
  @ApiProperty({ example: 'FAC-2026-001' })
  @IsString()
  @IsNotEmpty({ message: 'El número de factura es obligatorio.' })
  invoiceNumber: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'La marca/proveedor es obligatoria.' })
  brandId: string;

  @ApiPropertyOptional({ example: '2026-12-11T10:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  issueDate?: string;

  @ApiProperty({ example: '2027-01-11' })
  @IsDateString({}, { message: 'La fecha límite de pago es obligatoria.' })
  dueDate: string;

  @ApiPropertyOptional({ enum: InvoiceStatus, default: InvoiceStatus.PENDIENTE })
  @IsOptional()
  @IsEnum(InvoiceStatus)
  status?: InvoiceStatus;

  @ApiPropertyOptional({
    description: 'Total manual de la factura; si se omite se calcula desde los ítems',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  totalAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiProperty({ type: [InvoiceItemInputDto] })
  @IsArray()
  @ArrayMinSize(1, { message: 'La factura debe tener al menos un producto.' })
  @ValidateNested({ each: true })
  @Type(() => InvoiceItemInputDto)
  items: InvoiceItemInputDto[];
}

export class UpdateInvoiceDto extends CreateInvoiceDto {}

export class UpdateInvoiceStatusDto {
  @ApiProperty({ enum: InvoiceStatus })
  @IsEnum(InvoiceStatus)
  status: InvoiceStatus;
}

export class InvoiceFilterQueryDto {
  @IsOptional()
  @IsString()
  brandId?: string;

  @IsOptional()
  @IsEnum(InvoiceStatus)
  status?: InvoiceStatus;

  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;
}
