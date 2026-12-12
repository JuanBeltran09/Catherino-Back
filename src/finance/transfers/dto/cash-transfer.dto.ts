import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class CreateCashTransferDto {
  @ApiProperty({ example: 200000 })
  @Type(() => Number)
  @IsNumber()
  @Min(1, { message: 'El monto a retirar debe ser mayor a cero.' })
  amount: number;

  @ApiProperty({ example: 'Nequi Sebas' })
  @IsString()
  @IsNotEmpty({ message: 'Debes indicar de qué cuenta Nequi se retira el dinero.' })
  fromNequiAccount: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({ example: 'Retiro a caja en efectivo' })
  @IsOptional()
  @IsString()
  notes?: string;
}
