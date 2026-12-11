import { ConflictException } from '@nestjs/common';
import { PaymentMethod, Prisma, RecurrenceFrequency } from '@prisma/client';
import { ExpensesService } from './expenses.service';

describe('ExpensesService', () => {
  const createMockPrisma = () => {
    const tx = {
      recurringExpenseTemplate: { update: jest.fn() },
      expense: { create: jest.fn() },
    };
    const prisma = {
      recurringExpenseTemplate: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
      expense: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
      $transaction: jest.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
    };
    return { prisma, tx };
  };

  it('blocks double payment for the same recurring template and periodKey with 409', async () => {
    const { prisma } = createMockPrisma();
    prisma.recurringExpenseTemplate.findUnique.mockResolvedValue({
      id: 'tpl-luz',
      name: 'Luz',
      category: 'Servicios Públicos',
      frequency: RecurrenceFrequency.MENSUAL,
      estimatedAmount: new Prisma.Decimal(180000),
    });
    prisma.expense.findUnique.mockResolvedValue({
      id: 'exp-1',
      templateId: 'tpl-luz',
      periodKey: '2026-12',
    });

    const service = new ExpensesService(prisma as never);

    await expect(
      service.payRecurring('tpl-luz', {
        amount: 210000,
        paymentMethod: 'EFECTIVO',
        periodKey: '2026-12',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('pays recurring expense with variable amount and re-enables automatically in next month', async () => {
    const { prisma, tx } = createMockPrisma();
    prisma.recurringExpenseTemplate.findUnique.mockResolvedValue({
      id: 'tpl-luz',
      name: 'Luz',
      category: 'Servicios Públicos',
      frequency: RecurrenceFrequency.MENSUAL,
      estimatedAmount: new Prisma.Decimal(180000),
    });
    prisma.expense.findUnique.mockResolvedValue(null);
    tx.expense.create.mockResolvedValue({
      id: 'exp-2',
      concept: 'Luz (2026-12)',
      category: 'Servicios Públicos',
      amount: new Prisma.Decimal(215000),
      paymentMethod: PaymentMethod.NEQUI,
      nequiAccount: 'Nequi Flor',
      templateId: 'tpl-luz',
      periodKey: '2026-12',
    });

    const service = new ExpensesService(prisma as never);
    const paid = await service.payRecurring('tpl-luz', {
      amount: 215000,
      paymentMethod: 'NEQUI',
      nequiAccount: 'Nequi Flor',
      periodKey: '2026-12',
      updateEstimatedAmount: true,
    });

    expect(tx.recurringExpenseTemplate.update).toHaveBeenCalledWith({
      where: { id: 'tpl-luz' },
      data: { estimatedAmount: new Prisma.Decimal(215000) },
    });
    expect(paid.amount).toBe(215000);

    // Al consultar el mes siguiente (2027-01), no existe pago para 2027-01 -> paidInPeriod: false
    prisma.recurringExpenseTemplate.findMany.mockResolvedValue([
      {
        id: 'tpl-luz',
        name: 'Luz',
        category: 'Servicios Públicos',
        estimatedAmount: new Prisma.Decimal(215000),
        frequency: RecurrenceFrequency.MENSUAL,
        dueDay: 15,
        active: true,
        createdAt: new Date(2026, 10, 1),
      },
    ]);
    prisma.expense.findMany.mockResolvedValue([
      {
        id: 'exp-2',
        templateId: 'tpl-luz',
        periodKey: '2026-12',
        amount: new Prisma.Decimal(215000),
      },
    ]);

    const nextMonthList = await service.findRecurringWithStatus({
      referenceDate: '2027-01-05',
    });

    expect(nextMonthList[0].currentPeriodKey).toBe('2027-01');
    expect(nextMonthList[0].paidInPeriod).toBe(false);
  });
});
