import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AdminMfaService } from './admin-mfa.service';
import { CreateAdminDto, UpdateAdminDto } from './dto/admin.dto';
import { PasswordService } from './password.service';

const INVITE_TTL_MS = 48 * 60 * 60 * 1000;

@Injectable()
export class AdminsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly mfa: AdminMfaService,
  ) {}

  async findAll() {
    const admins = await this.prisma.adminUser.findMany({
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    });
    return admins.map((a) => this.serialize(a));
  }

  async create(dto: CreateAdminDto) {
    if (!dto.email && !dto.phone) {
      throw new BadRequestException(
        'Debes ingresar al menos un correo electrónico o un teléfono.',
      );
    }

    await this.assertUniqueIdentifier(dto.email, dto.phone);

    const activationCode = this.mfa.generateInviteCode();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
    const placeholderPassword = await this.passwords.hash(
      randomBytes(24).toString('base64url'),
    );

    const created = await this.prisma.adminUser.create({
      data: {
        displayName: dto.displayName,
        email: dto.email ?? null,
        phone: dto.phone ?? null,
        passwordHash: placeholderPassword,
        isActive: true,
        mfaEnabled: false,
        adminInviteCodeHash: this.mfa.hashInviteCode(activationCode),
        adminInviteExpiresAt: expiresAt,
      },
    });

    return {
      admin: this.serialize(created),
      activationCode,
      expiresAt,
    };
  }

  async reinvite(id: string) {
    const existing = await this.prisma.adminUser.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Administrador no encontrado.');
    }

    const activationCode = this.mfa.generateInviteCode();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);

    const [updated] = await this.prisma.$transaction([
      this.prisma.adminUser.update({
        where: { id },
        data: {
          isActive: true,
          mfaEnabled: false,
          mfaTotpSecretEncrypted: null,
          mfaRecoveryHashes: null,
          mfaConfirmedAt: null,
          mfaFailedAttempts: 0,
          mfaLockedUntil: null,
          sessionVersion: { increment: 1 },
          adminInviteCodeHash: this.mfa.hashInviteCode(activationCode),
          adminInviteExpiresAt: expiresAt,
        },
      }),
      this.prisma.adminRefreshSession.updateMany({
        where: { adminUserId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    return {
      admin: this.serialize(updated),
      activationCode,
      expiresAt,
    };
  }

  async update(id: string, dto: UpdateAdminDto, currentAdminId: string) {
    const existing = await this.prisma.adminUser.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Administrador no encontrado.');
    }

    const nextEmail = dto.email !== undefined ? dto.email : existing.email;
    const nextPhone = dto.phone !== undefined ? dto.phone : existing.phone;
    if (!nextEmail && !nextPhone) {
      throw new BadRequestException(
        'El administrador debe conservar al menos un correo electrónico o un teléfono.',
      );
    }

    if (dto.isActive === false) {
      if (id === currentAdminId) {
        throw new ForbiddenException(
          'No puedes desactivar tu propia cuenta administrativa.',
        );
      }
      await this.assertNotLastActiveAdmin(id);
    }

    await this.assertUniqueIdentifier(
      nextEmail ?? undefined,
      nextPhone ?? undefined,
      id,
    );

    const shouldRevoke = dto.isActive === false;
    const updated = await this.prisma.adminUser.update({
      where: { id },
      data: {
        ...(dto.displayName !== undefined
          ? { displayName: dto.displayName }
          : {}),
        ...(dto.email !== undefined ? { email: dto.email } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(shouldRevoke ? { sessionVersion: { increment: 1 } } : {}),
      },
    });

    if (shouldRevoke) {
      await this.prisma.adminRefreshSession.updateMany({
        where: { adminUserId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    return this.serialize(updated);
  }

  async remove(id: string, currentAdminId: string) {
    if (id === currentAdminId) {
      throw new ForbiddenException(
        'No puedes eliminar tu propia cuenta administrativa.',
      );
    }
    const existing = await this.prisma.adminUser.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Administrador no encontrado.');
    }
    if (existing.isActive) {
      await this.assertNotLastActiveAdmin(id);
    }

    await this.prisma.adminUser.delete({ where: { id } });
    return { deleted: true, id };
  }

  private async assertNotLastActiveAdmin(excludeId: string) {
    const otherActive = await this.prisma.adminUser.count({
      where: { isActive: true, id: { not: excludeId } },
    });
    if (otherActive === 0) {
      throw new ForbiddenException(
        'Debe permanecer al menos un administrador activo en el sistema.',
      );
    }
  }

  private async assertUniqueIdentifier(
    email?: string,
    phone?: string,
    excludeId?: string,
  ) {
    const conditions = [
      ...(email ? [{ email }] : []),
      ...(phone ? [{ phone }] : []),
    ];
    if (conditions.length === 0) return;

    const duplicate = await this.prisma.adminUser.findFirst({
      where: {
        OR: conditions,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true, email: true, phone: true },
    });

    if (duplicate) {
      throw new ConflictException(
        'Ya existe un administrador registrado con ese correo o teléfono.',
      );
    }
  }

  private serialize(admin: {
    id: string;
    displayName: string;
    email: string | null;
    phone: string | null;
    isActive: boolean;
    mfaEnabled: boolean;
    mfaConfirmedAt: Date | null;
    lastLoginAt: Date | null;
    adminInviteExpiresAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    const inviteActive = Boolean(
      !admin.mfaEnabled &&
        admin.adminInviteExpiresAt &&
        admin.adminInviteExpiresAt > new Date(),
    );
    return {
      id: admin.id,
      displayName: admin.displayName,
      email: admin.email,
      phone: admin.phone,
      isActive: admin.isActive,
      mfaEnabled: admin.mfaEnabled,
      mfaConfirmedAt: admin.mfaConfirmedAt,
      lastLoginAt: admin.lastLoginAt,
      invitePending: inviteActive,
      inviteExpiresAt: inviteActive ? admin.adminInviteExpiresAt : null,
      createdAt: admin.createdAt,
      updatedAt: admin.updatedAt,
    };
  }
}
