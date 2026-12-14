import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { AdminBootstrapService } from './admin-bootstrap.service';
import { AdminMfaService } from './admin-mfa.service';
import { AdminsController } from './admins.controller';
import { AdminsService } from './admins.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PasswordService } from './password.service';

@Module({
  imports: [JwtModule.register({})],
  controllers: [AdminAuthController, AdminsController],
  providers: [
    PasswordService,
    AdminMfaService,
    AdminAuthService,
    AdminsService,
    AdminBootstrapService,
    JwtAuthGuard,
  ],
  exports: [JwtAuthGuard, JwtModule, PasswordService, AdminMfaService],
})
export class AuthModule {}
