import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { PasswordService } from './password.service';

@Injectable()
export class AdminBootstrapService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AdminBootstrapService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
  ) {}

  async onApplicationBootstrap() {
    const phone =
      this.config.get<string>('INITIAL_ADMIN_PHONE')?.replace(/[^0-9]/g, '') ||
      undefined;
    const email =
      this.config.get<string>('INITIAL_ADMIN_EMAIL')?.trim().toLowerCase() ||
      undefined;
    const displayName =
      this.config.get<string>('INITIAL_ADMIN_NAME')?.trim() ||
      'Administrador Catherino';
    const password = this.config.get<string>('INITIAL_ADMIN_PASSWORD');

    if (!phone && !email && !password) return;
    if (
      (!phone && !email) ||
      (phone && !/^3\d{9}$/.test(phone)) ||
      (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
      !password ||
      password.length < 12
    ) {
      this.logger.warn(
        'La configuración del administrador inicial en .env no es válida.',
      );
      return;
    }

    const existing = await this.prisma.adminUser.findFirst({
      where: {
        OR: [
          ...(phone ? [{ phone }] : []),
          ...(email ? [{ email }] : []),
        ],
      },
      select: { id: true },
    });
    if (existing) return;

    await this.prisma.adminUser.create({
      data: {
        phone: phone ?? null,
        email: email ?? null,
        displayName,
        passwordHash: await this.passwords.hash(password),
        isActive: true,
        mfaEnabled: false,
      },
    });
    this.logger.log(
      `Se creó el administrador inicial (${email ?? phone}) listo para vincular Authenticator.`,
    );
  }
}
