import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateCategoryDto {
  @ApiProperty({ example: 'Camisas' })
  @IsString()
  @IsNotEmpty({ message: 'El nombre de la categoría es obligatorio.' })
  name: string;

  @ApiProperty({ example: ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'] })
  @IsArray()
  @IsString({ each: true })
  defaultSizes: string[];
}

export class UpdateCategoryDto {
  @ApiPropertyOptional({ example: 'Camisas' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional({ example: ['XS', 'S', 'M', 'L', 'XL'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  defaultSizes?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
