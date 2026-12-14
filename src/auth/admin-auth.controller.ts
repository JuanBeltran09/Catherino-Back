import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminAuthService } from './admin-auth.service';
import { AuthenticatedAdmin, CurrentAdmin } from './current-admin.decorator';
import {
  AdminLoginDto,
  AdminOnboardingStartDto,
  AdminOnboardingVerifyDto,
  AdminRefreshDto,
  AdminVerifyMfaDto,
} from './dto/auth.dto';
import { Public } from './public.decorator';

interface HttpCookieRequest {
  secure?: boolean;
  headers: Record<string, string | string[] | undefined>;
}

interface HttpCookieOptions {
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'lax' | 'none' | 'strict';
  path: string;
  maxAge?: number;
}

interface HttpCookieResponse {
  cookie(name: string, val: string, options: HttpCookieOptions): unknown;
  clearCookie(name: string, options: HttpCookieOptions): unknown;
}

const ADMIN_REFRESH_COOKIE = 'catherino_admin_refresh';
// Cookie de refresco válida por 1 año
const REFRESH_COOKIE_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

@ApiTags('Auth')
@Controller('auth')
export class AdminAuthController {
  constructor(private readonly adminAuth: AdminAuthService) {}

  @Public()
  @Post('login')
  login(@Body() body: AdminLoginDto) {
    return this.adminAuth.login(body);
  }

  @Public()
  @Post('2fa/verify')
  async verify2fa(
    @Body() body: AdminVerifyMfaDto,
    @Headers('user-agent') userAgent: string | undefined,
    @Req() req: HttpCookieRequest,
    @Res({ passthrough: true }) res: HttpCookieResponse,
  ) {
    const session = await this.adminAuth.verify2fa(body, userAgent);
    this.setRefreshCookie(req, res, session.refreshToken);
    return {
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      user: session.user,
    };
  }

  @Public()
  @Post('onboarding/start')
  startOnboarding(@Body() body: AdminOnboardingStartDto) {
    return this.adminAuth.startOnboarding(body);
  }

  @Public()
  @Post('onboarding/verify')
  async verifyOnboarding(
    @Body() body: AdminOnboardingVerifyDto,
    @Headers('user-agent') userAgent: string | undefined,
    @Req() req: HttpCookieRequest,
    @Res({ passthrough: true }) res: HttpCookieResponse,
  ) {
    const result = await this.adminAuth.verifyOnboarding(body, userAgent);
    if ('refreshToken' in result && result.refreshToken) {
      this.setRefreshCookie(req, res, result.refreshToken);
      const { refreshToken: _omitted, ...safePayload } = result;
      return safePayload;
    }
    return result;
  }

  @Public()
  @Post('refresh')
  async refresh(
    @Body() body: AdminRefreshDto | undefined,
    @Headers('user-agent') userAgent: string | undefined,
    @Req() req: HttpCookieRequest,
    @Res({ passthrough: true }) res: HttpCookieResponse,
  ) {
    const refreshToken =
      this.readCookie(req, ADMIN_REFRESH_COOKIE) ?? body?.refreshToken ?? '';
    try {
      const session = await this.adminAuth.refresh(refreshToken, userAgent);
      this.setRefreshCookie(req, res, session.refreshToken);
      return {
        accessToken: session.accessToken,
        expiresIn: session.expiresIn,
        user: session.user,
      };
    } catch (error) {
      this.clearRefreshCookie(req, res);
      throw error;
    }
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentAdmin() admin: AuthenticatedAdmin) {
    return this.adminAuth.getProfile(admin.id);
  }

  @ApiBearerAuth()
  @Post('logout')
  async logout(
    @CurrentAdmin() admin: AuthenticatedAdmin,
    @Req() req: HttpCookieRequest,
    @Res({ passthrough: true }) res: HttpCookieResponse,
  ) {
    this.clearRefreshCookie(req, res);
    return this.adminAuth.logout(admin.id);
  }

  private isHttpsRequest(req: HttpCookieRequest): boolean {
    const forwardedProto = req.headers['x-forwarded-proto'];
    const proto = Array.isArray(forwardedProto)
      ? forwardedProto[0]
      : forwardedProto;
    return Boolean(
      req.secure || proto?.split(',')[0]?.trim().toLowerCase() === 'https',
    );
  }

  private setRefreshCookie(
    req: HttpCookieRequest,
    res: HttpCookieResponse,
    refreshToken: string,
  ) {
    const isHttps = this.isHttpsRequest(req);
    res.cookie(ADMIN_REFRESH_COOKIE, refreshToken, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? 'none' : 'lax',
      path: '/',
      maxAge: REFRESH_COOKIE_MAX_AGE_MS,
    });
  }

  private clearRefreshCookie(req: HttpCookieRequest, res: HttpCookieResponse) {
    const isHttps = this.isHttpsRequest(req);
    res.clearCookie(ADMIN_REFRESH_COOKIE, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? 'none' : 'lax',
      path: '/',
    });
  }

  private readCookie(req: HttpCookieRequest, name: string): string | undefined {
    const header = req.headers.cookie;
    const rawCookie = Array.isArray(header) ? header.join('; ') : header;
    if (!rawCookie) return undefined;
    for (const part of rawCookie.split(';')) {
      const separator = part.indexOf('=');
      if (separator < 0) continue;
      const key = part.slice(0, separator).trim();
      if (key === name) {
        return decodeURIComponent(part.slice(separator + 1).trim());
      }
    }
    return undefined;
  }
}
