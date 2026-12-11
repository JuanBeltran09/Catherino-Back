import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SalesService } from './sales.service';

describe('SalesService', () => {
  const createMockPrisma = () => {
    const tx = {
      productVariant: {
        findUnique: jest.fn(),
        updateMany: jest.fn(),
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
});
