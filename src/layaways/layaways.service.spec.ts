import { LayawayStatus, PaymentMethod, Prisma } from '@prisma/client';
import { LayawaysService } from './layaways.service';

describe('LayawaysService', () => {
  const createMockPrisma = () => {
    const tx = {
      productVariant: {
        findUnique: jest.fn(),
        updateMany: jest.fn(),
      },
      layaway: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      layawayPayment: {
        create: jest.fn(),
      },
      sale: {
        create: jest.fn(),
      },
    };
    const prisma = {
      $transaction: jest.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
    };
    return { prisma, tx };
  };

  it('reserves stock atomically on creation without creating a Sale', async () => {
    const { prisma, tx } = createMockPrisma();
    tx.productVariant.findUnique.mockResolvedValue({
      id: 'v1',
      size: 'L',
      stock: 4,
      active: true,
      purchasePrice: new Prisma.Decimal(60000),
      product: { id: 'p1', name: 'Chaqueta', active: true },
    });
    tx.productVariant.updateMany.mockResolvedValue({ count: 1 });
    tx.layaway.create.mockResolvedValue({
      id: 'lay-1',
      customerName: 'Ana',
      totalAmount: new Prisma.Decimal(100000),
      paidAmount: new Prisma.Decimal(40000),
      refundedAmount: new Prisma.Decimal(0),
      status: LayawayStatus.ACTIVO,
      items: [],
      payments: [
        {
          id: 'lp-1',
          amount: new Prisma.Decimal(40000),
          paymentMethod: PaymentMethod.NEQUI,
          nequiAccount: 'Nequi Sebas',
        },
      ],
    });

    const service = new LayawaysService(prisma as never);
    const res = await service.create({
      customerName: 'Ana',
      initialPayment: 40000,
      paymentMethod: 'NEQUI',
      nequiAccount: 'Nequi Sebas',
      items: [{ productVariantId: 'v1', quantity: 1, agreedUnitPrice: 100000 }],
    });

    expect(tx.productVariant.updateMany).toHaveBeenCalledWith({
      where: { id: 'v1', active: true, stock: { gte: 1 } },
      data: { stock: { decrement: 1 }, reservedStock: { increment: 1 } },
    });
    expect(tx.sale.create).not.toHaveBeenCalled();
    expect(res.pendingBalance).toBe(60000);
  });

  it('creates Sale with MIXTO when completing a layaway paid with multiple methods', async () => {
    const { prisma, tx } = createMockPrisma();
    tx.layaway.findUnique.mockResolvedValue({
      id: 'lay-1',
      customerName: 'Ana',
      totalAmount: new Prisma.Decimal(100000),
      paidAmount: new Prisma.Decimal(40000),
      status: LayawayStatus.ACTIVO,
      items: [
        {
          id: 'li-1',
          productVariantId: 'v1',
          quantity: 1,
          agreedUnitPrice: new Prisma.Decimal(100000),
          unitCostSnapshot: new Prisma.Decimal(60000),
        },
      ],
      payments: [
        {
          id: 'lp-1',
          amount: new Prisma.Decimal(40000),
          paymentMethod: PaymentMethod.NEQUI,
          nequiAccount: 'Nequi Sebas',
        },
      ],
    });
    tx.layawayPayment.create.mockResolvedValue({
      id: 'lp-2',
      amount: new Prisma.Decimal(60000),
      paymentMethod: PaymentMethod.EFECTIVO,
      nequiAccount: null,
    });
    tx.productVariant.updateMany.mockResolvedValue({ count: 1 });
    tx.sale.create.mockResolvedValue({ id: 'sale-1' });
    tx.layaway.update.mockResolvedValue({
      id: 'lay-1',
      totalAmount: new Prisma.Decimal(100000),
      paidAmount: new Prisma.Decimal(100000),
      refundedAmount: new Prisma.Decimal(0),
      status: LayawayStatus.RETIRADO,
      items: [],
      payments: [],
      sale: { id: 'sale-1', saleDate: new Date() },
    });

    const service = new LayawaysService(prisma as never);
    const result = await service.complete('lay-1', {
      finalPayment: { amount: 60000, paymentMethod: 'EFECTIVO' },
    });

    expect(tx.sale.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          layawayId: 'lay-1',
          paymentMethod: PaymentMethod.MIXTO,
          totalAmount: new Prisma.Decimal(100000),
          totalCost: new Prisma.Decimal(60000),
          totalProfit: new Prisma.Decimal(40000),
        }),
      }),
    );
    expect(result.status).toBe(LayawayStatus.RETIRADO);
  });

  it('returns reservedStock back to stock when cancelling an active layaway', async () => {
    const { prisma, tx } = createMockPrisma();
    tx.layaway.findUnique.mockResolvedValue({
      id: 'lay-1',
      paidAmount: new Prisma.Decimal(40000),
      status: LayawayStatus.ACTIVO,
      notes: null,
      items: [{ productVariantId: 'v1', quantity: 2 }],
    });
    tx.productVariant.updateMany.mockResolvedValue({ count: 1 });
    tx.layaway.update.mockResolvedValue({
      id: 'lay-1',
      totalAmount: new Prisma.Decimal(100000),
      paidAmount: new Prisma.Decimal(40000),
      refundedAmount: new Prisma.Decimal(40000),
      status: LayawayStatus.CANCELADO,
      items: [],
      payments: [],
    });

    const service = new LayawaysService(prisma as never);
    const res = await service.cancel('lay-1', {
      refunded: true,
      refundMethod: 'NEQUI',
      refundNequiAccount: 'Nequi Sebas',
    });

    expect(tx.productVariant.updateMany).toHaveBeenCalledWith({
      where: { id: 'v1', reservedStock: { gte: 2 } },
      data: {
        reservedStock: { decrement: 2 },
        stock: { increment: 2 },
        active: true,
      },
    });
    expect(res.status).toBe(LayawayStatus.CANCELADO);
    expect(res.refundedAmount).toBe(40000);
  });
});
