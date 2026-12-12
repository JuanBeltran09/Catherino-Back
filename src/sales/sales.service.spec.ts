import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SalesService } from './sales.service';

describe('SalesService', () => {
  const createMockPrisma = () => {
    const tx = {
      productVariant: {
        findUnique: jest.fn(),
        updateMany: jest.fn(),
        update: jest.fn(),
      },
      sale: {
        create: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
      },
      saleItem: { deleteMany: jest.fn() },
      salePayment: { deleteMany: jest.fn() },
      expense: { findMany: jest.fn() },
      cashTransfer: { findMany: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
    };
    return { prisma, tx };
  };

  it('rejects NEQUI sale without nequiAccount', async () => {
    const { prisma } = createMockPrisma();
    const service = new SalesService(prisma as never);

    await expect(
      service.create({
        paymentMethod: 'NEQUI',
        nequiAccount: '   ',
        items: [{ productVariantId: 'v1', quantity: 1, unitSalePrice: 50000 }],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws 409 Conflict when atomic stock decrement finds insufficient stock', async () => {
    const { prisma, tx } = createMockPrisma();
    tx.productVariant.findUnique.mockResolvedValue({
      id: 'v1',
      size: 'M',
      stock: 1,
      active: true,
      purchasePrice: new Prisma.Decimal(30000),
      product: { id: 'p1', name: 'Camisa Polo', active: true },
    });
    tx.productVariant.updateMany.mockResolvedValue({ count: 0 });

    const service = new SalesService(prisma as never);

    await expect(
      service.create({
        paymentMethod: 'EFECTIVO',
        items: [{ productVariantId: 'v1', quantity: 2, unitSalePrice: 50000 }],
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('freezes variant purchasePrice as unitCost in SaleItem', async () => {
    const { prisma, tx } = createMockPrisma();
    tx.productVariant.findUnique.mockResolvedValue({
      id: 'v1',
      size: 'M',
      stock: 5,
      active: true,
      purchasePrice: new Prisma.Decimal(10000),
      product: { id: 'p1', name: 'Producto 1', active: true },
    });
    tx.productVariant.updateMany.mockResolvedValue({ count: 1 });
    tx.sale.create.mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
      id: 'sale-1',
      ...data,
      payments: [
        {
          id: 'sp-1',
          amount: new Prisma.Decimal(50000),
          paymentMethod: 'NEQUI',
          nequiAccount: 'Nequi Sebas',
        },
      ],
      items: [
        {
          productVariantId: 'v1',
          quantity: 2,
          unitSalePrice: new Prisma.Decimal(25000),
          unitCost: new Prisma.Decimal(10000),
          subtotal: new Prisma.Decimal(50000),
          profit: new Prisma.Decimal(30000),
        },
      ],
    }));

    const service = new SalesService(prisma as never);
    const result = await service.create({
      paymentMethod: 'NEQUI',
      nequiAccount: 'Nequi Sebas',
      items: [{ productVariantId: 'v1', quantity: 2, unitSalePrice: 25000 }],
    });

    expect(result.totalAmount).toBe(50000);
    expect(result.totalCost).toBe(20000);
    expect(result.totalProfit).toBe(30000);
    expect(result.nequiAccount).toBe('Nequi Sebas');
  });

  it('supports MIXTO sales with split payments totaling the sale amount', async () => {
    const { prisma, tx } = createMockPrisma();
    tx.productVariant.findUnique.mockResolvedValue({
      id: 'v1',
      size: 'M',
      stock: 5,
      active: true,
      purchasePrice: new Prisma.Decimal(30000),
      product: { id: 'p1', name: 'Camisa', active: true },
    });
    tx.productVariant.updateMany.mockResolvedValue({ count: 1 });
    tx.sale.create.mockResolvedValue({
      id: 'sale-mix',
      totalAmount: new Prisma.Decimal(80000),
      totalCost: new Prisma.Decimal(30000),
      totalProfit: new Prisma.Decimal(50000),
      paymentMethod: 'MIXTO',
      nequiAccount: null,
      payments: [
        {
          id: 'sp1',
          amount: new Prisma.Decimal(50000),
          paymentMethod: 'EFECTIVO',
          nequiAccount: null,
        },
        {
          id: 'sp2',
          amount: new Prisma.Decimal(30000),
          paymentMethod: 'NEQUI',
          nequiAccount: 'Nequi Sebas',
        },
      ],
      items: [],
    });

    const service = new SalesService(prisma as never);
    const res = await service.create({
      paymentMethod: 'MIXTO',
      payments: [
        { amount: 50000, paymentMethod: 'EFECTIVO' },
        { amount: 30000, paymentMethod: 'NEQUI', nequiAccount: 'Nequi Sebas' },
      ],
      items: [{ productVariantId: 'v1', quantity: 1, unitSalePrice: 80000 }],
    });

    expect(res.paymentMethod).toBe('MIXTO');
    expect(res.payments).toHaveLength(2);
  });

  it('blocks editing a Nequi sale to EFECTIVO if that Nequi money was already withdrawn (prevents negative Nequi)', async () => {
    const { prisma, tx } = createMockPrisma();
    tx.sale.findUnique.mockResolvedValue({
      id: 'sale-nq',
      cancelled: false,
      layawayId: null,
      totalAmount: new Prisma.Decimal(10000),
      paymentMethod: 'NEQUI',
      nequiAccount: 'Nequi Juan',
      items: [
        {
          productVariantId: 'v1',
          quantity: 1,
          unitCost: new Prisma.Decimal(5000),
        },
      ],
      payments: [
        {
          amount: new Prisma.Decimal(10000),
          paymentMethod: 'NEQUI',
          nequiAccount: 'Nequi Juan',
        },
      ],
    });
    tx.productVariant.findUnique.mockResolvedValue({
      id: 'v1',
      size: 'M',
      stock: 4,
      active: true,
      purchasePrice: new Prisma.Decimal(5000),
      product: { id: 'p1', name: 'Camisa', active: true },
    });
    // Saldo actual en Nequi Juan: $10.000 recibidos - $10.000 retirados = $0
    tx.sale.findMany.mockResolvedValue([
      {
        id: 'sale-nq',
        layawayId: null,
        layaway: null,
        totalAmount: new Prisma.Decimal(10000),
        paymentMethod: 'NEQUI',
        nequiAccount: 'Nequi Juan',
        payments: [
          {
            amount: new Prisma.Decimal(10000),
            paymentMethod: 'NEQUI',
            nequiAccount: 'Nequi Juan',
          },
        ],
      },
    ]);
    tx.expense.findMany.mockResolvedValue([]);
    tx.cashTransfer.findMany.mockResolvedValue([
      {
        fromNequiAccount: 'Nequi Juan',
        amount: new Prisma.Decimal(10000),
      },
    ]);

    const service = new SalesService(prisma as never);
    await expect(
      service.update('sale-nq', {
        paymentMethod: 'EFECTIVO',
        items: [{ productVariantId: 'v1', quantity: 1, unitSalePrice: 10000 }],
      }),
    ).rejects.toThrow(ConflictException);
  });
});
