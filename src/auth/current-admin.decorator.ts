import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface AuthenticatedAdmin {
  id: string;
  displayName: string;
  email: string | null;
  phone: string | null;
  sessionVersion: number;
}

export const CurrentAdmin = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedAdmin => {
    const request = ctx.switchToHttp().getRequest<{ admin: AuthenticatedAdmin }>();
    return request.admin;
  },
);
