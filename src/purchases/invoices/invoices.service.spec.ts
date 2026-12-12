import { ConflictException } from '@nestjs/common';
import { InvoiceStatus, Prisma } from '@prisma/client';
import { InvoicesService } from './invoices.service';

describe('InvoicesService', () => {
  const createMockPrisma = () => {
    const tx = {
      product: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      category: {
        findUnique: jest.fn(),
      },
      productVariant: {
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
      },
      purchaseInvoice: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      purchaseInvoiceItem: {
        deleteMany: jest.fn(),
      },
    };

    const prisma = {
      brand: { findUnique: jest.fn() },
      $transaction: jest.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
    };

    return { prisma, tx };
  };

  it('creates a new variant/lot when an invoice arrives with a higher cost ($20) while keeping existing $10 stock untouched', async () => {
    const { prisma, tx } = createMockPrisma();
    prisma.brand.findUnique.mockResolvedValue({ id: 'brand-1', name: 'Naga' });

    tx.product.findUnique.mockResolvedValue({
      id: 'prod-1',
      name: 'Producto 1',
      purchasePrice: new Prisma.Decimal(10),
      minSalePrice: new Prisma.Decimal(15),
      salePrice: new Prisma.Decimal(25),
    });
    tx.product.update.mockResolvedValue({ id: 'prod-1' });

    // No existe variante con costo 20 (la de costo 10 tiene stock=5 y queda intacta)
    tx.productVariant.findUnique.mockResolvedValue(null);
    tx.productVariant.updateMany.mockResolvedValue({ count: 0 });
    tx.productVariant.create.mockResolvedValue({
      id: 'var-cost-20',
      productId: 'prod-1',
      size: 'M',
      purchasePrice: new Prisma.Decimal(20),
      stock: 10,
      reservedStock: 0,
    });
    tx.purchaseInvoice.create.mockResolvedValue({
      id: 'inv-2',
      invoiceNumber: 'FAC-002',
      totalAmount: new Prisma.Decimal(200),
      items: [
        {
          id: 'item-1',
          quantity: 10,
          unitCost: new Prisma.Decimal(20),
          subtotal: new Prisma.Decimal(200),
        },
      ],
    });

    const service = new InvoicesService(prisma as never);
    const result = await service.create({
      invoiceNumber: 'FAC-002',
      brandId: 'brand-1',
      dueDate: '2027-01-15',
      items: [
        {
          productId: 'prod-1',
          unitCost: 20,
          sizes: [{ size: 'M', quantity: 10 }],
        },
      ],
    });

    // Verifica que archivó únicamente variantes agotadas (stock=0, reservedStock=0)
    expect(tx.productVariant.updateMany).toHaveBeenCalledWith({
      where: {
        productId: 'prod-1',
        size: 'M',
        stock: 0,
        reservedStock: 0,
        active: true,
      },
      data: { active: false },
    });

    // Verifica creación de nuevo lote con costo 20
    expect(tx.productVariant.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          productId: 'prod-1',
          size: 'M',
          purchasePrice: new Prisma.Decimal(20),
          stock: 10,
        }),
      }),
    );
    expect(result.totalAmount).toBe(200);
  });

  it('increments existing variant stock when invoice arrives at the exact same cost', async () => {
    const { prisma, tx } = createMockPrisma();
    prisma.brand.findUnique.mockResolvedValue({ id: 'brand-1', name: 'Naga' });
    tx.product.findUnique.mockResolvedValue({
      id: 'prod-1',
      name: 'Producto 1',
      purchasePrice: new Prisma.Decimal(10),
      minSalePrice: new Prisma.Decimal(15),
      salePrice: new Prisma.Decimal(25),
    });
    tx.product.update.mockResolvedValue({ id: 'prod-1' });
    tx.productVariant.findUnique.mockResolvedValue({
      id: 'var-cost-10',
      productId: 'prod-1',
      size: 'M',
      purchasePrice: new Prisma.Decimal(10),
      stock: 5,
    });
    tx.productVariant.update.mockResolvedValue({
      id: 'var-cost-10',
      stock: 12,
    });
    tx.purchaseInvoice.create.mockResolvedValue({
      id: 'inv-3',
      invoiceNumber: 'FAC-003',
      totalAmount: new Prisma.Decimal(70),
      items: [],
    });

    const service = new InvoicesService(prisma as never);
    await service.create({
      invoiceNumber: 'FAC-003',
      brandId: 'brand-1',
      dueDate: '2027-01-15',
      items: [
        {
          productId: 'prod-1',
          unitCost: 10,
          sizes: [{ size: 'M', quantity: 7 }],
        },
      ],
    });

    expect(tx.productVariant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'var-cost-10' },
        data: expect.objectContaining({ stock: { increment: 7 }, active: true }),
      }),
    );
    expect(tx.productVariant.create).not.toHaveBeenCalled();
  });

  it('reconciles net stock delta when editing an invoice quantity', async () => {
    const { prisma, tx } = createMockPrisma();
    prisma.brand.findUnique.mockResolvedValue({ id: 'brand-1', name: 'Naga' });
    tx.purchaseInvoice.findUnique.mockResolvedValue({
      id: 'inv-1',
      status: InvoiceStatus.PENDIENTE,
      paidAt: null,
      issueDate: new Date('2026-12-10'),
      items: [
        {
          id: 'ii-1',
          productVariantId: 'var-1',
          quantity: 10,
          productVariant: {
            id: 'var-1',
            size: 'M',
            product: { id: 'prod-1', name: 'Camisa' },
          },
        },
      ],
    });
    tx.product.findUnique.mockResolvedValue({
      id: 'prod-1',
      name: 'Camisa',
      minSalePrice: new Prisma.Decimal(50000),
      salePrice: new Prisma.Decimal(70000),
    });
    tx.product.update.mockResolvedValue({ id: 'prod-1' });
    tx.productVariant.findUnique.mockResolvedValue({ id: 'var-1' });
    tx.productVariant.updateMany.mockResolvedValue({ count: 1 });
    tx.purchaseInvoiceItem.deleteMany.mockResolvedValue({ count: 1 });
    tx.purchaseInvoice.update.mockResolvedValue({
      id: 'inv-1',
      invoiceNumber: 'FAC-001-EDIT',
      totalAmount: new Prisma.Decimal(320000),
      items: [],
    });

    const service = new InvoicesService(prisma as never);
    const updated = await service.update('inv-1', {
      invoiceNumber: 'FAC-001-EDIT',
      brandId: 'brand-1',
      dueDate: '2027-01-20',
      items: [
        {
          productId: 'prod-1',
          unitCost: 40000,
          sizes: [{ size: 'M', quantity: 8 }],
        },
      ],
    });

    // Delta neto: 8 - 10 = -2 -> solo descuenta 2 unidades
    expect(tx.productVariant.updateMany).toHaveBeenCalledWith({
      where: { id: 'var-1', stock: { gte: 2 } },
      data: { stock: { decrement: 2 } },
    });
    expect(updated.invoiceNumber).toBe('FAC-001-EDIT');
  });

  it('throws 409 Conflict if editing an invoice would cause negative stock', async () => {
    const { prisma, tx } = createMockPrisma();
    prisma.brand.findUnique.mockResolvedValue({ id: 'brand-1', name: 'Naga' });
    tx.purchaseInvoice.findUnique.mockResolvedValue({
      id: 'inv-1',
      status: InvoiceStatus.PENDIENTE,
      paidAt: null,
      issueDate: new Date('2026-12-10'),
      items: [
        {
          id: 'ii-1',
          productVariantId: 'var-1',
          quantity: 10,
          productVariant: {
            id: 'var-1',
            size: 'M',
            product: { id: 'prod-1', name: 'Camisa' },
          },
        },
      ],
    });
    tx.product.findUnique.mockResolvedValue({
      id: 'prod-1',
      name: 'Camisa',
      minSalePrice: new Prisma.Decimal(50000),
      salePrice: new Prisma.Decimal(70000),
    });
    tx.product.update.mockResolvedValue({ id: 'prod-1' });
    tx.productVariant.findUnique.mockResolvedValue({ id: 'var-1' });
    // Ya se vendieron unidades y no alcanza el stock disponible para reducir 7
    tx.productVariant.updateMany.mockResolvedValue({ count: 0 });

    const service = new InvoicesService(prisma as never);
    await expect(
      service.update('inv-1', {
        invoiceNumber: 'FAC-001',
        brandId: 'brand-1',
        dueDate: '2027-01-20',
        items: [
          {
            productId: 'prod-1',
            unitCost: 40000,
            sizes: [{ size: 'M', quantity: 3 }],
          },
        ],
      }),
    ).rejects.toThrow(ConflictException);
  });
});
