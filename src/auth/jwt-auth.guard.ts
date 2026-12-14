import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedAdmin } from './current-admin.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';

interface AdminAccessPayload {
  sub?: string;
  scope?: string;
  sessionVersion?: number;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      admin?: AuthenticatedAdmin;
    }>();

    const authHeader = request.headers.authorization;
    const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
    if (!raw || !raw.startsWith('Bearer ')) {
      throw new UnauthorizedException('Autenticación administrativa requerida.');
    }

    const token = raw.slice(7).trim();
    if (!token) {
      throw new UnauthorizedException('Token de acceso faltante.');
    }

    let payload: AdminAccessPayload;
    try {
      payload = await this.jwt.verifyAsync<AdminAccessPayload>(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Token de acceso inválido o expirado.');
    }

    if (!payload.sub || payload.scope !== 'admin') {
      throw new UnauthorizedException('Token no autorizado para administración.');
    }

    const admin = await this.prisma.adminUser.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        displayName: true,
        email: true,
        phone: true,
        isActive: true,
        mfaEnabled: true,
        sessionVersion: true,
      },
    });

    if (
      !admin ||
      !admin.isActive ||
      !admin.mfaEnabled ||
      admin.sessionVersion !== payload.sessionVersion
    ) {
      throw new UnauthorizedException('La sesión administrativa ya no es válida.');
    }

    request.admin = {
      id: admin.id,
      displayName: admin.displayName,
      email: admin.email,
      phone: admin.phone,
      sessionVersion: admin.sessionVersion,
    };

    return true;
  }
}
