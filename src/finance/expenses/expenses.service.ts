import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PaymentMethod, Prisma } from '@prisma/client';
import { assertNequiAccount } from '../../common/constants/payment-method';
import { resolveDateRange } from '../../common/utils/date-range.util';
import {
  getNextPeriodLabel,
  getPeriodKey,
  getPreviousPeriodKeys,
} from '../../common/utils/period-key.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateExpenseDto,
  CreateRecurringTemplateDto,
  ExpenseFilterQueryDto,
  PayRecurringExpenseDto,
  RecurringQueryDto,
  UpdateRecurringTemplateDto,
} from './dto/expense.dto';

@Injectable()
export class ExpensesService {
  constructor(private readonly prisma: PrismaService) {}

  private mapExpense<T extends { amount: Prisma.Decimal }>(expense: T) {
    return {
      ...expense,
      amount: Number(expense.amount),
    };
  }

  async findAll(query: ExpenseFilterQueryDto) {
    const { start, end } = resolveDateRange(query);

    const expenses = await this.prisma.expense.findMany({
      where: {
        date: { gte: start, lte: end },
        ...(query.category
          ? { category: { contains: query.category.trim(), mode: 'insensitive' } }
          : {}),
        ...(query.paymentMethod
          ? { paymentMethod: query.paymentMethod as PaymentMethod }
          : {}),
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      include: {
        template: { select: { id: true, name: true, frequency: true } },
      },
    });

    return expenses.map((e) => this.mapExpense(e));
  }

  async createDirect(dto: CreateExpenseDto) {
    const normalizedNequi = assertNequiAccount(
      dto.paymentMethod,
      dto.nequiAccount,
    );

    const created = await this.prisma.expense.create({
      data: {
        concept: dto.concept.trim(),
        category: dto.category.trim(),
        amount: new Prisma.Decimal(dto.amount),
        date: dto.date ? new Date(dto.date) : new Date(),
        paymentMethod: dto.paymentMethod as PaymentMethod,
        nequiAccount: normalizedNequi,
        templateId: null,
        periodKey: null,
        notes: dto.notes?.trim() || null,
      },
    });

    return this.mapExpense(created);
  }

  async remove(id: string) {
    const existing = await this.prisma.expense.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Gasto no encontrado.');
    }
    return this.prisma.expense.delete({ where: { id } });
  }

  async findRecurringWithStatus(query: RecurringQueryDto) {
    const refDate = query.referenceDate
      ? new Date(`${query.referenceDate}T12:00:00`)
      : new Date();
    const includeInactive = query.includeInactive === 'true';

    const templates = await this.prisma.recurringExpenseTemplate.findMany({
      where: includeInactive ? undefined : { active: true },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });

    if (templates.length === 0) return [];

    const templateIds = templates.map((t) => t.id);
    const targetKeysByTemplate = new Map<string, string>();
    const prevKeysByTemplate = new Map<string, string[]>();
    const allKeysToCheck = new Set<string>();

    for (const tpl of templates) {
      const targetKey =
        query.periodKey?.trim() || getPeriodKey(tpl.frequency, refDate);
      targetKeysByTemplate.set(tpl.id, targetKey);
      allKeysToCheck.add(targetKey);

      const prevKeys = getPreviousPeriodKeys(
        tpl.frequency,
        refDate,
        tpl.createdAt,
        3,
      );
      prevKeysByTemplate.set(tpl.id, prevKeys);
      prevKeys.forEach((k) => allKeysToCheck.add(k));
    }

    const expenses = await this.prisma.expense.findMany({
      where: {
        templateId: { in: templateIds },
        periodKey: { in: Array.from(allKeysToCheck) },
      },
    });

    const expenseLookup = new Map<string, (typeof expenses)[number]>();
    for (const exp of expenses) {
      if (exp.templateId && exp.periodKey) {
        expenseLookup.set(`${exp.templateId}::${exp.periodKey}`, exp);
      }
    }

    return templates.map((tpl) => {
      const currentPeriodKey = targetKeysByTemplate.get(tpl.id)!;
      const paidExpense =
        expenseLookup.get(`${tpl.id}::${currentPeriodKey}`) ?? null;
      const prevKeys = prevKeysByTemplate.get(tpl.id) ?? [];
      const unpaidPreviousPeriods = prevKeys.filter(
        (k) => !expenseLookup.has(`${tpl.id}::${k}`),
      );

      return {
        ...tpl,
        estimatedAmount: Number(tpl.estimatedAmount),
        currentPeriodKey,
        paidInPeriod: Boolean(paidExpense),
        paidExpense: paidExpense ? this.mapExpense(paidExpense) : null,
        nextPeriodLabel: getNextPeriodLabel(tpl.frequency, refDate),
        unpaidPreviousPeriods,
      };
    });
  }

  createTemplate(dto: CreateRecurringTemplateDto) {
    return this.prisma.recurringExpenseTemplate
      .create({
        data: {
          name: dto.name.trim(),
          category: dto.category.trim(),
          estimatedAmount: new Prisma.Decimal(dto.estimatedAmount),
          frequency: dto.frequency,
          dueDay: dto.dueDay ?? null,
        },
      })
      .then((t) => ({ ...t, estimatedAmount: Number(t.estimatedAmount) }));
  }

  async updateTemplate(id: string, dto: UpdateRecurringTemplateDto) {
    const existing = await this.prisma.recurringExpenseTemplate.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('Plantilla de gasto recurrente no encontrada.');
    }

    const updated = await this.prisma.recurringExpenseTemplate.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.category !== undefined ? { category: dto.category.trim() } : {}),
        ...(dto.estimatedAmount !== undefined
          ? { estimatedAmount: new Prisma.Decimal(dto.estimatedAmount) }
          : {}),
        ...(dto.frequency !== undefined ? { frequency: dto.frequency } : {}),
        ...(dto.dueDay !== undefined ? { dueDay: dto.dueDay } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
      },
    });

    return { ...updated, estimatedAmount: Number(updated.estimatedAmount) };
  }

  async removeTemplate(id: string) {
    const tpl = await this.prisma.recurringExpenseTemplate.findUnique({
      where: { id },
      include: { _count: { select: { expenses: true } } },
    });
    if (!tpl) {
      throw new NotFoundException('Plantilla de gasto recurrente no encontrada.');
    }

    if (tpl._count.expenses > 0) {
      return this.prisma.recurringExpenseTemplate.update({
        where: { id },
        data: { active: false },
      });
    }

    return this.prisma.recurringExpenseTemplate.delete({ where: { id } });
  }

  async payRecurring(id: string, dto: PayRecurringExpenseDto) {
    const normalizedNequi = assertNequiAccount(
      dto.paymentMethod,
      dto.nequiAccount,
    );

    const template = await this.prisma.recurringExpenseTemplate.findUnique({
      where: { id },
    });
    if (!template) {
      throw new NotFoundException('Plantilla de gasto recurrente no encontrada.');
    }

    const payDate = dto.date ? new Date(dto.date) : new Date();
    const targetPeriodKey =
      dto.periodKey?.trim() || getPeriodKey(template.frequency, payDate);

    const alreadyPaid = await this.prisma.expense.findUnique({
      where: {
        templateId_periodKey: {
          templateId: id,
          periodKey: targetPeriodKey,
        },
      },
    });

    if (alreadyPaid) {
      throw new ConflictException(
        `El gasto "${template.name}" ya fue marcado como pagado para el período ${targetPeriodKey}.`,
      );
    }

    const created = await this.prisma.$transaction(async (tx) => {
      if (dto.updateEstimatedAmount) {
        await tx.recurringExpenseTemplate.update({
          where: { id },
          data: { estimatedAmount: new Prisma.Decimal(dto.amount) },
        });
      }

      return tx.expense.create({
        data: {
          concept: `${template.name} (${targetPeriodKey})`,
          category: template.category,
          amount: new Prisma.Decimal(dto.amount),
          date: payDate,
          paymentMethod: dto.paymentMethod as PaymentMethod,
          nequiAccount: normalizedNequi,
          templateId: id,
          periodKey: targetPeriodKey,
          notes: dto.notes?.trim() || null,
        },
        include: {
          template: { select: { id: true, name: true, frequency: true } },
        },
      });
    });

    return this.mapExpense(created);
  }
}
