import { LayawayStatus, PaymentMethod, Prisma } from '@prisma/client';
import { ReportsService } from './reports.service';

describe('ReportsService', () => {
  it('includes withdrawn layaway payments in Cash Flow on withdrawal day alongside direct MIXTO sales', async () => {
    const today = new Date(2026, 11, 11, 14, 0, 0);

    const prisma = {
      sale: {
        findMany: jest.fn().mockResolvedValue([
          // Venta directa MIXTA por $50.000 ($30.000 Efectivo + $20.000 Nequi Sebas)
          {
            id: 'sale-direct',
            saleDate: today,
            totalAmount: new Prisma.Decimal(50000),
            totalCost: new Prisma.Decimal(30000),
            totalProfit: new Prisma.Decimal(20000),
            paymentMethod: PaymentMethod.MIXTO,
            nequiAccount: null,
            layawayId: null,
            layaway: null,
            payments: [
              {
                id: 'sp-1',
                amount: new Prisma.Decimal(30000),
                paymentMethod: PaymentMethod.EFECTIVO,
                nequiAccount: null,
              },
              {
                id: 'sp-2',
                amount: new Prisma.Decimal(20000),
                paymentMethod: PaymentMethod.NEQUI,
                nequiAccount: 'Nequi Sebas',
              },
            ],
            items: [
              {
                quantity: 1,
                subtotal: new Prisma.Decimal(50000),
                profit: new Prisma.Decimal(20000),
                productVariant: {
                  product: {
                    id: 'p1',
                    name: 'Camisa',
                    code: 'C1',
                    brand: { name: 'Naga' },
                  },
                },
              },
            ],
          },
          // Apartado retirado hoy por $100.000 ($40.000 abono previo en Efectivo + $60.000 restante en Nequi Flor)
          {
            id: 'sale-from-layaway',
            saleDate: today,
            totalAmount: new Prisma.Decimal(100000),
            totalCost: new Prisma.Decimal(60000),
            totalProfit: new Prisma.Decimal(40000),
            paymentMethod: PaymentMethod.MIXTO,
            nequiAccount: null,
            layawayId: 'lay-1',
            layaway: {
              payments: [
                {
                  id: 'lp-1',
                  amount: new Prisma.Decimal(40000),
                  paymentMethod: PaymentMethod.EFECTIVO,
                  nequiAccount: null,
                },
                {
                  id: 'lp-2',
                  amount: new Prisma.Decimal(60000),
                  paymentMethod: PaymentMethod.NEQUI,
                  nequiAccount: 'Nequi Flor',
                },
              ],
            },
            payments: [],
            items: [
              {
                quantity: 1,
                subtotal: new Prisma.Decimal(100000),
                profit: new Prisma.Decimal(40000),
                productVariant: {
                  product: {
                    id: 'p2',
                    name: 'Chaqueta',
                    code: 'CH1',
                    brand: { name: 'Patprimo' },
                  },
                },
              },
            ],
          },
        ]),
      },
      layawayPayment: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      expense: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'exp-1',
            amount: new Prisma.Decimal(15000),
            paymentMethod: PaymentMethod.EFECTIVO,
            nequiAccount: null,
            date: today,
          },
        ]),
      },
      layaway: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              id: 'lay-active',
              status: LayawayStatus.ACTIVO,
              totalAmount: new Prisma.Decimal(80000),
              paidAmount: new Prisma.Decimal(25000),
              items: [{ quantity: 1 }],
            },
          ]),
      },
      cashTransfer: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'tr-1',
            amount: new Prisma.Decimal(10000),
            fromMethod: PaymentMethod.NEQUI,
            fromNequiAccount: 'Nequi Sebas',
            toMethod: PaymentMethod.EFECTIVO,
            toNequiAccount: null,
            date: today,
            notes: 'Retiro a caja',
          },
        ]),
      },
    };

    const service = new ReportsService(prisma as never);
    const summary = await service.getSummary({
      period: 'day',
      date: '2026-12-11',
    });

    // Ventas: $50.000 directa + $100.000 apartado retirado = $150.000 (transferencia NO altera ventas ni ganancias)
    expect(summary.accrued.totalSalesAmount).toBe(150000);
    expect(summary.accrued.netProfit).toBe(45000);

    // Flujo de Caja Real hoy: $150.000 - $15.000 gastos = $135.000
    expect(summary.cashFlow.totalCashIn).toBe(150000);
    expect(summary.cashFlow.totalCashOut).toBe(15000);
    expect(summary.cashFlow.netCashFlow).toBe(135000);
    // Efectivo: $30.000 + $40.000 + $10.000 (retiro de Nequi Sebas) = $80.000
    // Nequi: $20.000 (Nequi Sebas) - $10.000 (retiro) + $60.000 (Nequi Flor) = $70.000
    expect(summary.cashFlow.byPaymentMethod).toEqual({
      EFECTIVO: 80000,
      TARJETA: 0,
      NEQUI: 70000,
    });
    expect(summary.cashFlow.byNequiAccount).toEqual([
      { account: 'Nequi Flor', total: 60000 },
      { account: 'Nequi Sebas', total: 10000 },
    ]);
    expect(summary.cashFlow.totalTransferredToCash).toBe(10000);
  });

  it('computes accumulated historical Nequi balances minus expenses and transfers', async () => {
    const prisma = {
      sale: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 's1',
            layawayId: null,
            layaway: null,
            totalAmount: new Prisma.Decimal(30000),
            paymentMethod: PaymentMethod.NEQUI,
            nequiAccount: 'Nequi Sebas',
            payments: [
              {
                amount: new Prisma.Decimal(30000),
                paymentMethod: PaymentMethod.NEQUI,
                nequiAccount: 'Nequi Sebas',
              },
            ],
          },
          {
            id: 's2',
            layawayId: null,
            layaway: null,
            totalAmount: new Prisma.Decimal(50000),
            paymentMethod: PaymentMethod.NEQUI,
            nequiAccount: 'Nequi Sebas',
            payments: [
              {
                amount: new Prisma.Decimal(50000),
                paymentMethod: PaymentMethod.NEQUI,
                nequiAccount: 'Nequi Sebas',
              },
            ],
          },
        ]),
      },
      expense: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      cashTransfer: {
        findMany: jest.fn().mockResolvedValue([
          {
            amount: new Prisma.Decimal(40000),
            fromNequiAccount: 'Nequi Sebas',
          },
        ]),
      },
    };

    const service = new ReportsService(prisma as never);
    const balances = await service.getNequiBalances();

    expect(balances).toEqual([
      {
        account: 'Nequi Sebas',
        totalReceived: 80000,
        totalExpenses: 0,
        totalTransferredToCash: 40000,
        pendingBalance: 40000,
      },
    ]);
  });
});
