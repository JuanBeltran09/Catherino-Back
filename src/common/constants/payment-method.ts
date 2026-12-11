import { BadRequestException } from '@nestjs/common';

export const DIRECT_PAYMENT_METHODS = ['EFECTIVO', 'TARJETA', 'NEQUI'] as const;
export type DirectPaymentMethod = (typeof DIRECT_PAYMENT_METHODS)[number];

export function assertNequiAccount(
  paymentMethod: string,
  nequiAccount?: string | null,
): string | null {
  if (paymentMethod === 'NEQUI') {
    const trimmed = nequiAccount?.trim();
    if (!trimmed) {
      throw new BadRequestException(
        'Debes especificar a qué cuenta Nequi se realizó el pago (ej. "Nequi Sebas").',
      );
    }
    return trimmed;
  }
  return null;
}
