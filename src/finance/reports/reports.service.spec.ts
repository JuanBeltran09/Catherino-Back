import { LayawayStatus, PaymentMethod, Prisma } from '@prisma/client';
import { ReportsService } from './reports.service';

describe('ReportsService', () => {
  it('separates Accrued Sales/Profit from Real Cash Flow without double counting withdrawn layaways', async () => {
    const today = new Date(2026, 11, 11, 14, 0, 0);

    const prisma = {
      sale: {
        findMany: jest.fn().mockResolvedValue([
          // Venta directa en Efectivo por $50.000 (costo $30.000, ganancia $20.000)
          {
            id: 'sale-direct',
            saleDate: today,
            totalAmount: new Prisma.Decimal(50000),
            totalCost: new Prisma.Decimal(30000),
            totalProfit: new Prisma.Decimal(20000),
            paymentMethod: PaymentMethod.EFECTIVO,
            nequiAccount: null,
            layawayId: null,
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
          // Apartado retirado hoy por $100.000 (costo $60.000, ganancia $40.000)
          // cuyo abono inicial ($40.000) entró hace 10 días y hoy solo entró el saldo final ($60.000)
          {
            id: 'sale-from-layaway',
            saleDate: today,
            totalAmount: new Prisma.Decimal(100000),
            totalCost: new Prisma.Decimal(60000),
            totalProfit: new Prisma.Decimal(40000),
            paymentMethod: PaymentMethod.MIXTO,
            nequiAccount: null,
            layawayId: 'lay-1',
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
        // Solo el abono final de hoy por $60.000 en Nequi Sebas cayó en la fecha consultada
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'lp-final',
            amount: new Prisma.Decimal(60000),
            paymentMethod: PaymentMethod.NEQUI,
            nequiAccount: 'Nequi Sebas',
            paidAt: today,
          },
        ]),
      },
      expense: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'exp-1',
            amount: new Prisma.Decimal(15000),
            date: today,
          },
        ]),
      },
      layaway: {
        findMany: jest
          .fn()
          // Primera llamada: refundedLayawaysInPeriod
          .mockResolvedValueOnce([])
          // Segunda llamada: activeLayaways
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
    };

    const service = new ReportsService(prisma as never);
    const summary = await service.getSummary({
      period: 'day',
      date: '2026-12-11',
    });

    // Ventas devengadas: $50.000 + $100.000 = $150.000; Ganancia bruta: $60.000; Neta: $45.000
    expect(summary.accrued.totalSalesAmount).toBe(150000);
    expect(summary.accrued.grossProfit).toBe(60000);
    expect(summary.accrued.totalExpenses).toBe(15000);
    expect(summary.accrued.netProfit).toBe(45000);

    // Flujo de caja hoy: $50.000 (venta directa) + $60.000 (abono final) = $110.000 (SIN doble conteo!)
    expect(summary.cashFlow.directSalesCashIn).toBe(50000);
    expect(summary.cashFlow.layawayPaymentsCashIn).toBe(60000);
    expect(summary.cashFlow.totalCashIn).toBe(110000);
    expect(summary.cashFlow.netCashFlow).toBe(95000);
    expect(summary.cashFlow.byPaymentMethod).toEqual({
      EFECTIVO: 50000,
      TARJETA: 0,
      NEQUI: 60000,
    });
    expect(summary.cashFlow.byNequiAccount).toEqual([
      {
        account: 'Nequi Sebas',
        directSales: 0,
        layawayPayments: 60000,
        total: 60000,
      },
    ]);

    // Control de apartados activos
    expect(summary.layawaysControl).toEqual({
      activeCount: 1,
      heldAmount: 25000,
      pendingBalance: 55000,
      reservedItemsCount: 1,
    });
  });
});
