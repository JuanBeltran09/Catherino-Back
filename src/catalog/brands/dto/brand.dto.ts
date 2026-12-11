import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateBrandDto {
  @ApiProperty({ example: 'Naga' })
  @IsString()
  @IsNotEmpty({ message: 'El nombre de la marca es obligatorio.' })
  name: string;

  @ApiPropertyOptional({ example: 'Tel: 3101234567' })
  @IsOptional()
  @IsString()
  contactInfo?: string;
}

export class UpdateBrandDto {
  @ApiPropertyOptional({ example: 'Naga' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional({ example: 'Tel: 3101234567' })
  @IsOptional()
  @IsString()
  contactInfo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
