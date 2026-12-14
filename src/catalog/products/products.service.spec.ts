import { Prisma } from '@prisma/client';
import { ProductsService } from './products.service';

describe('ProductsService stockStatus filter', () => {
  it('queries Prisma with variants.some.stock > 0 when stockStatus=in_stock', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'p1',
        name: 'Camisa Oxford',
        purchasePrice: new Prisma.Decimal(30000),
        minSalePrice: new Prisma.Decimal(50000),
        salePrice: new Prisma.Decimal(70000),
        variants: [
          {
            id: 'v1',
            size: 'M',
            stock: 4,
            reservedStock: 0,
            purchasePrice: new Prisma.Decimal(30000),
            minSalePrice: null,
            salePrice: null,
          },
        ],
      },
    ]);
    const service = new ProductsService({ product: { findMany } } as never);
    const result = await service.findAll({ stockStatus: 'in_stock' });

    expect(result).toHaveLength(1);
    expect(result[0].totalStock).toBe(4);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            { variants: { some: { active: true, stock: { gt: 0 } } } },
          ]),
        }),
      }),
    );
  });

  it('queries Prisma with NOT variants.some.stock > 0 when stockStatus=out_of_stock', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'p2',
        name: 'Jean Agotado',
        purchasePrice: new Prisma.Decimal(40000),
        minSalePrice: new Prisma.Decimal(70000),
        salePrice: new Prisma.Decimal(90000),
        variants: [],
      },
    ]);
    const service = new ProductsService({ product: { findMany } } as never);
    const result = await service.findAll({ stockStatus: 'out_of_stock' });

    expect(result).toHaveLength(1);
    expect(result[0].totalStock).toBe(0);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            {
              NOT: {
                variants: { some: { active: true, stock: { gt: 0 } } },
              },
            },
          ]),
        }),
      }),
    );
  });
});
