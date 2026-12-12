import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';

@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  catch(exception: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    this.logger.error(
      `Prisma error ${exception.code}: ${exception.message}`,
      exception.meta ? JSON.stringify(exception.meta) : undefined,
    );

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = `Error inesperado en base de datos (${exception.code}).`;

    switch (exception.code) {
      case 'P2002': {
        status = HttpStatus.CONFLICT;
        const target = Array.isArray(exception.meta?.target)
          ? exception.meta.target.join(', ')
          : String(exception.meta?.target ?? 'registro');
        message = `Ya existe un registro duplicado para (${target}).`;
        break;
      }
      case 'P2025': {
        status = HttpStatus.NOT_FOUND;
        message = 'El registro solicitado no fue encontrado.';
        break;
      }
      case 'P2003': {
        status = HttpStatus.BAD_REQUEST;
        message = 'Referencia inválida: uno de los registros relacionados no existe.';
        break;
      }
      case 'P2028': {
        status = HttpStatus.GATEWAY_TIMEOUT;
        message =
          'La operación tardó demasiado en base de datos. Por favor intenta guardar nuevamente.';
        break;
      }
      default:
        break;
    }

    response.status(status).json({
      statusCode: status,
      message,
      code: exception.code,
    });
  }
}
