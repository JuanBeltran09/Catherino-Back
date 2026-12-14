import { Transform } from 'class-transformer';
import { IsOptional, IsString, Length, Matches } from 'class-validator';

export function normalizeAdminIdentifier(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (raw.includes('@')) {
    return raw.toLowerCase();
  }
  return raw.replace(/[^0-9]/g, '');
}

export class AdminLoginDto {
  @Transform(({ value }) => normalizeAdminIdentifier(value))
  @IsString()
  @Length(3, 160)
  @Matches(/^(3\d{9}|[^\s@]+@[^\s@]+\.[^\s@]+)$/, {
    message: 'Ingresa un correo válido o un teléfono colombiano de 10 dígitos.',
  })
  identifier: string;

  @IsString()
  @Length(8, 128, { message: 'La contraseña debe tener al menos 8 caracteres.' })
  password: string;
}

export class AdminVerifyMfaDto {
  @IsString()
  @Length(10, 2000)
  tempToken: string;

  @Transform(({ value }) => String(value ?? '').trim().toUpperCase())
  @IsString()
  @Length(6, 20)
  code: string;
}

export class AdminOnboardingStartDto {
  @Transform(({ value }) => normalizeAdminIdentifier(value))
  @IsString()
  @Length(3, 160)
  @Matches(/^(3\d{9}|[^\s@]+@[^\s@]+\.[^\s@]+)$/, {
    message: 'Ingresa un correo válido o un teléfono colombiano de 10 dígitos.',
  })
  identifier: string;

  @Transform(({ value }) => String(value ?? '').replace(/[^0-9]/g, ''))
  @IsString()
  @Matches(/^\d{6}$/, {
    message: 'El código de activación debe tener 6 dígitos.',
  })
  activationCode: string;

  @IsString()
  @Length(12, 128, {
    message: 'La contraseña debe tener entre 12 y 128 caracteres.',
  })
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,128}$/, {
    message:
      'La contraseña debe incluir mayúscula, minúscula, número y símbolo.',
  })
  password: string;
}

export class AdminOnboardingVerifyDto {
  @IsString()
  @Length(10, 2000)
  enrollmentToken: string;

  @Transform(({ value }) => String(value ?? '').replace(/[^0-9]/g, ''))
  @IsString()
  @Matches(/^\d{6}$/, {
    message: 'El código de Authenticator debe tener 6 dígitos.',
  })
  code: string;
}

export class AdminRefreshDto {
  @IsOptional()
  @IsString()
  refreshToken?: string;
}
