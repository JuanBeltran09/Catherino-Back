import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';

export class CreateAdminDto {
  @Transform(({ value }) => String(value ?? '').trim())
  @IsString()
  @IsNotEmpty({ message: 'El nombre del administrador es obligatorio.' })
  @Length(2, 120)
  displayName: string;

  @IsOptional()
  @Transform(({ value }) => {
    const clean = String(value ?? '').trim().toLowerCase();
    return clean || undefined;
  })
  @IsEmail({}, { message: 'Ingresa un correo electrónico válido.' })
  email?: string;

  @IsOptional()
  @Transform(({ value }) => {
    const clean = String(value ?? '').replace(/[^0-9]/g, '');
    return clean || undefined;
  })
  @Matches(/^3\d{9}$/, {
    message: 'El teléfono debe ser un celular colombiano de 10 dígitos.',
  })
  phone?: string;
}

export class UpdateAdminDto {
  @IsOptional()
  @Transform(({ value }) => {
    const clean = String(value ?? '').trim();
    return clean || undefined;
  })
  @IsString()
  @Length(2, 120)
  displayName?: string;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === null || value === '') return null;
    return String(value).trim().toLowerCase();
  })
  @IsEmail({}, { message: 'Ingresa un correo electrónico válido.' })
  email?: string | null;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === null || value === '') return null;
    const clean = String(value).replace(/[^0-9]/g, '');
    return clean || null;
  })
  @Matches(/^3\d{9}$/, {
    message: 'El teléfono debe ser un celular colombiano de 10 dígitos.',
  })
  phone?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
