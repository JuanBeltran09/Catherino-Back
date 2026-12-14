import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AdminUser, Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AdminMfaService } from './admin-mfa.service';
import {
  AdminLoginDto,
  AdminOnboardingStartDto,
  AdminOnboardingVerifyDto,
  AdminVerifyMfaDto,
} from './dto/auth.dto';
import { PasswordService } from './password.service';

const MFA_MAX_ATTEMPTS = 5;
const MFA_LOCK_MS = 15 * 60 * 1000;
const TEMP_TOKEN_TTL = '5m';
const ENROLLMENT_TOKEN_TTL = '10m';
// Token de inicio de sesión y sesión de refresco válidos por 1 año
const ACCESS_TOKEN_TTL = '365d';
const ACCESS_TOKEN_TTL_SECONDS = 365 * 24 * 60 * 60;
const ADMIN_REFRESH_DAYS = 365;
const DUMMY_SCRYPT_HASH = `${'00'.repeat(16)}.${'00'.repeat(64)}`;

interface AdminChallengePayload {
  purpose: 'admin_mfa';
  sub: string;
  sessionVersion: number;
}

interface AdminEnrollmentPayload {
  purpose: 'admin_mfa_enrollment';
  sub: string;
  sessionVersion: number;
  autoLogin?: boolean;
}

@Injectable()
export class AdminAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly passwords: PasswordService,
    private readonly mfa: AdminMfaService,
  ) {}

  async login(data: AdminLoginDto) {
    const user = await this.findByIdentifier(data.identifier);
    const passwordValid = await this.passwords.verify(
      data.password,
      user?.passwordHash ?? DUMMY_SCRYPT_HASH,
    );

    if (!user || !user.isActive || !passwordValid) {
      throw new UnauthorizedException('Credenciales administrativas inválidas.');
    }

    this.assertNotMfaLocked(user.mfaLockedUntil);

    if (user.mfaEnabled && user.mfaTotpSecretEncrypted) {
      const tempToken = await this.jwt.signAsync(
        {
          purpose: 'admin_mfa',
          sessionVersion: user.sessionVersion,
        } satisfies Omit<AdminChallengePayload, 'sub'>,
        {
          secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
          subject: user.id,
          expiresIn: TEMP_TOKEN_TTL,
        },
      );

      return {
        requires2Fa: true,
        requiresMfaSetup: false,
        tempToken,
        expiresIn: 300,
      };
    }

    const enrollment = await this.prepareMfaEnrollment(user, {}, true);
    return {
      requires2Fa: false,
      requiresMfaSetup: true,
      ...enrollment,
    };
  }

  async verify2fa(data: AdminVerifyMfaDto, userAgent?: string) {
    const payload = await this.verifyToken<AdminChallengePayload>(
      data.tempToken,
      'admin_mfa',
      'El desafío de verificación venció. Inicia sesión nuevamente.',
    );

    const user = await this.prisma.adminUser.findUnique({
      where: { id: payload.sub },
    });
    if (
      !user ||
      !user.isActive ||
      !user.mfaEnabled ||
      !user.mfaTotpSecretEncrypted ||
      user.sessionVersion !== payload.sessionVersion
    ) {
      throw new UnauthorizedException('La sesión administrativa ya no es válida.');
    }

    this.assertNotMfaLocked(user.mfaLockedUntil);

    const secret = this.mfa.decryptTotpSecret(user.mfaTotpSecretEncrypted);
    let valid = this.mfa.verifyTotp(secret, data.code);
    let remainingRecoveryHashes: string[] | null = null;

    if (!valid) {
      remainingRecoveryHashes = this.mfa.consumeRecoveryCode(
        user.mfaRecoveryHashes,
        data.code,
      );
      valid = remainingRecoveryHashes !== null;
    }

    if (!valid) {
      await this.recordMfaFailure(user.id, user.mfaFailedAttempts);
      throw new UnauthorizedException(
        'Código de verificación Authenticator inválido.',
      );
    }

    const now = new Date();
    const updated = await this.prisma.adminUser.update({
      where: { id: user.id },
      data: {
        sessionVersion: { increment: 1 },
        mfaFailedAttempts: 0,
        mfaLockedUntil: null,
        lastLoginAt: now,
        mfaConfirmedAt: user.mfaConfirmedAt ?? now,
        ...(remainingRecoveryHashes
          ? { mfaRecoveryHashes: JSON.stringify(remainingRecoveryHashes) }
          : {}),
      },
    });

    return this.createAdminSession(updated, userAgent);
  }

  async startOnboarding(data: AdminOnboardingStartDto) {
    const user = await this.findByIdentifier(data.identifier);
    const now = new Date();

    if (
      !user ||
      !user.isActive ||
      user.mfaEnabled ||
      !user.adminInviteCodeHash ||
      !user.adminInviteExpiresAt ||
      user.adminInviteExpiresAt <= now ||
      !this.mfa.verifyInviteCode(user.adminInviteCodeHash, data.activationCode)
    ) {
      throw new BadRequestException(
        'El código de activación no es válido, expiró o ya fue usado.',
      );
    }

    const passwordHash = await this.passwords.hash(data.password);
    return this.prepareMfaEnrollment(user, { passwordHash }, false);
  }

  async verifyOnboarding(data: AdminOnboardingVerifyDto, userAgent?: string) {
    const payload = await this.verifyToken<AdminEnrollmentPayload>(
      data.enrollmentToken,
      'admin_mfa_enrollment',
      'La configuración de Authenticator venció. Inicia el proceso nuevamente.',
    );

    const user = await this.prisma.adminUser.findUnique({
      where: { id: payload.sub },
    });
    if (
      !user ||
      !user.isActive ||
      user.mfaEnabled ||
      !user.mfaTotpSecretEncrypted ||
      user.sessionVersion !== payload.sessionVersion
    ) {
      throw new UnauthorizedException(
        'La activación administrativa ya no es válida.',
      );
    }

    this.assertNotMfaLocked(user.mfaLockedUntil);

    const secret = this.mfa.decryptTotpSecret(user.mfaTotpSecretEncrypted);
    if (!this.mfa.verifyTotp(secret, data.code)) {
      await this.recordMfaFailure(user.id, user.mfaFailedAttempts);
      throw new UnauthorizedException(
        'El código de 6 dígitos de Authenticator no es válido.',
      );
    }

    const now = new Date();
    const updated = await this.prisma.adminUser.update({
      where: { id: user.id },
      data: {
        mfaEnabled: true,
        mfaConfirmedAt: now,
        adminInviteCodeHash: null,
        adminInviteExpiresAt: null,
        mfaFailedAttempts: 0,
        mfaLockedUntil: null,
        sessionVersion: { increment: 1 },
        ...(payload.autoLogin ? { lastLoginAt: now } : {}),
      },
    });

    if (payload.autoLogin) {
      const session = await this.createAdminSession(updated, userAgent);
      return {
        activated: true,
        ...session,
      };
    }

    return {
      activated: true,
      message:
        'Cuenta administrativa activada. Inicia sesión con tu contraseña y Authenticator.',
    };
  }

  async refresh(refreshToken: string, userAgent?: string) {
    if (!refreshToken) {
      throw new UnauthorizedException('No hay una sesión administrativa activa.');
    }
    const tokenHash = this.hashToken(refreshToken);
    const session = await this.prisma.adminRefreshSession.findUnique({
      where: { tokenHash },
      include: { adminUser: true },
    });

    if (
      !session ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      !session.adminUser.isActive ||
      !session.adminUser.mfaEnabled
    ) {
      throw new UnauthorizedException('La sesión administrativa ya no es válida.');
    }

    await this.prisma.adminRefreshSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });

    return this.createAdminSession(session.adminUser, userAgent);
  }

  async getProfile(adminId: string) {
    const user = await this.prisma.adminUser.findUnique({
      where: { id: adminId },
    });
    if (!user || !user.isActive || !user.mfaEnabled) {
      throw new UnauthorizedException(
        'La cuenta administrativa ya no está autorizada.',
      );
    }
    return this.serializeAdmin(user);
  }

  async logout(adminId: string) {
    await this.prisma.$transaction([
      this.prisma.adminUser.update({
        where: { id: adminId },
        data: { sessionVersion: { increment: 1 } },
      }),
      this.prisma.adminRefreshSession.updateMany({
        where: { adminUserId: adminId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    return { success: true };
  }

  private async prepareMfaEnrollment(
    user: AdminUser,
    extraUpdates: Prisma.AdminUserUpdateInput,
    autoLogin: boolean,
  ) {
    const secret = this.mfa.generateTotpSecret();
    const recoveryCodes = this.mfa.generateRecoveryCodes();
    const accountLabel = user.email ?? user.phone ?? user.id;
    const provisioningUri = this.mfa.buildProvisioningUri(accountLabel, secret);
    const qrDataUrl = await this.mfa.generateQrDataUrl(provisioningUri);

    const updated = await this.prisma.adminUser.update({
      where: { id: user.id },
      data: {
        ...extraUpdates,
        mfaTotpSecretEncrypted: this.mfa.encryptTotpSecret(secret),
        mfaEnabled: false,
        mfaRecoveryHashes: JSON.stringify(
          recoveryCodes.map((code) => this.mfa.hashRecoveryCode(code)),
        ),
        mfaFailedAttempts: 0,
        mfaLockedUntil: null,
        sessionVersion: { increment: 1 },
      },
      select: { id: true, sessionVersion: true },
    });

    const enrollmentToken = await this.jwt.signAsync(
      {
        purpose: 'admin_mfa_enrollment',
        sessionVersion: updated.sessionVersion,
        autoLogin,
      } satisfies Omit<AdminEnrollmentPayload, 'sub'>,
      {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        subject: updated.id,
        expiresIn: ENROLLMENT_TOKEN_TTL,
      },
    );

    return {
      enrollmentToken,
      qrDataUrl,
      manualSetupKey: secret,
      recoveryCodes,
      expiresIn: 600,
    };
  }

  private async createAdminSession(user: AdminUser, userAgent?: string) {
    const accessToken = await this.jwt.signAsync(
      {
        scope: 'admin',
        sessionVersion: user.sessionVersion,
        phone: user.phone,
        email: user.email,
      },
      {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        subject: user.id,
        expiresIn: ACCESS_TOKEN_TTL,
      },
    );

    const refreshToken = randomBytes(48).toString('base64url');
    await this.prisma.adminRefreshSession.create({
      data: {
        adminUserId: user.id,
        tokenHash: this.hashToken(refreshToken),
        expiresAt: new Date(
          Date.now() + ADMIN_REFRESH_DAYS * 24 * 60 * 60 * 1000,
        ),
        userAgent: userAgent?.slice(0, 500),
      },
    });

    return {
      accessToken,
      refreshToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user: this.serializeAdmin(user),
    };
  }

  private async verifyToken<T extends { purpose: string; sub: string }>(
    token: string,
    expectedPurpose: T['purpose'],
    errorMessage: string,
  ): Promise<T> {
    try {
      const payload = await this.jwt.verifyAsync<T>(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });
      if (payload.purpose !== expectedPurpose || !payload.sub) {
        throw new UnauthorizedException(errorMessage);
      }
      return payload;
    } catch {
      throw new UnauthorizedException(errorMessage);
    }
  }

  private assertNotMfaLocked(lockedUntil: Date | null) {
    if (lockedUntil && lockedUntil > new Date()) {
      throw new HttpException(
        'La verificación Authenticator está bloqueada temporalmente por intentos fallidos. Intenta nuevamente en unos minutos.',
        HttpStatus.LOCKED,
      );
    }
  }

  private async recordMfaFailure(userId: string, currentAttempts: number) {
    const failedAttempts = currentAttempts + 1;
    const lockUntil =
      failedAttempts >= MFA_MAX_ATTEMPTS
        ? new Date(Date.now() + MFA_LOCK_MS)
        : null;
    await this.prisma.adminUser.update({
      where: { id: userId },
      data: {
        mfaFailedAttempts: lockUntil ? 0 : failedAttempts,
        mfaLockedUntil: lockUntil,
      },
    });
    if (lockUntil) {
      throw new HttpException(
        'Demasiados intentos fallidos. Acceso MFA bloqueado durante 15 minutos.',
        HttpStatus.LOCKED,
      );
    }
  }

  private findByIdentifier(identifier: string) {
    const normalized = identifier.trim();
    return normalized.includes('@')
      ? this.prisma.adminUser.findFirst({
          where: { email: normalized.toLowerCase() },
        })
      : this.prisma.adminUser.findFirst({ where: { phone: normalized } });
  }

  private serializeAdmin(user: AdminUser) {
    return {
      id: user.id,
      displayName: user.displayName || 'Administrador Catherino',
      email: user.email,
      phone: user.phone,
      isActive: user.isActive,
      mfaEnabled: user.mfaEnabled,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
    };
  }

  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }
}
