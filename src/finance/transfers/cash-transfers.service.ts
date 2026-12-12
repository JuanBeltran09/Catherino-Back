import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PaymentMethod, Prisma } from '@prisma/client';
import { DateRangeQueryDto } from '../../common/dto/date-range.dto';
import { resolveDateRange } from '../../common/utils/date-range.util';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCashTransferDto } from './dto/cash-transfer.dto';

@Injectable()
export class CashTransfersService {
  constructor(private readonly prisma: PrismaService) {}

  private async getAvailableNequiBalance(accountName: string): Promise<number> {
    const target = accountName.trim().toLowerCase();

    const [sales, expenses, transfers] = await Promise.all([
      this.prisma.sale.findMany({
        where: { cancelled: false },
        include: {
          payments: true,
          layaway: { include: { payments: true } },
        },
      }),
      this.prisma.expense.findMany({
        where: { paymentMethod: PaymentMethod.NEQUI },
        select: { nequiAccount: true, amount: true },
      }),
      this.prisma.cashTransfer.findMany({
        where: { fromMethod: PaymentMethod.NEQUI },
        select: { fromNequiAccount: true, amount: true },
      }),
    ]);

    let received = 0;
    for (const sale of sales) {
      const lines =
        sale.layawayId &&
        sale.layaway?.payments &&
        sale.layaway.payments.length > 0
          ? sale.layaway.payments.map((p) => ({
              amount: Number(p.amount),
              paymentMethod: p.paymentMethod,
              nequiAccount: p.nequiAccount,
            }))
          : sale.payments && sale.payments.length > 0
            ? sale.payments.map((p) => ({
                amount: Number(p.amount),
                paymentMethod: p.paymentMethod,
                nequiAccount: p.nequiAccount,
              }))
            : [
                {
                  amount: Number(sale.totalAmount),
                  paymentMethod: sale.paymentMethod,
                  nequiAccount: sale.nequiAccount,
                },
              ];

      for (const line of lines) {
        if (
          line.paymentMethod === PaymentMethod.NEQUI &&
          (line.nequiAccount?.trim() || '').toLowerCase() === target
        ) {
          received += line.amount;
        }
      }
    }

    let spent = 0;
    for (const exp of expenses) {
      if ((exp.nequiAccount?.trim() || '').toLowerCase() === target) {
        spent += Number(exp.amount);
      }
    }

    let transferred = 0;
    for (const tr of transfers) {
      if ((tr.fromNequiAccount?.trim() || '').toLowerCase() === target) {
        transferred += Number(tr.amount);
      }
    }

    return Math.max(0, received - spent - transferred);
  }

  async findAll(query: DateRangeQueryDto) {
    const { start, end } = resolveDateRange(query);
    const rows = await this.prisma.cashTransfer.findMany({
      where: { date: { gte: start, lte: end } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
  }

  async create(dto: CreateCashTransferDto) {
    const account = dto.fromNequiAccount.trim();
    const available = await this.getAvailableNequiBalance(account);

    if (available <= 0) {
      throw new BadRequestException(
        `La cuenta "${account}" no tiene saldo disponible para retirar.`,
      );
    }

    if (Number(dto.amount) > available + 0.01) {
      throw new BadRequestException(
        `El monto a retirar ($${dto.amount}) supera el saldo disponible en "${account}" ($${available}).`,
      );
    }

    const created = await this.prisma.cashTransfer.create({
      data: {
        amount: new Prisma.Decimal(dto.amount),
        fromMethod: PaymentMethod.NEQUI,
        fromNequiAccount: account,
        toMethod: PaymentMethod.EFECTIVO,
        toNequiAccount: null,
        date: dto.date ? new Date(dto.date) : new Date(),
        notes: dto.notes?.trim() || null,
      },
    });
    return { ...created, amount: Number(created.amount) };
  }

  async remove(id: string) {
    const existing = await this.prisma.cashTransfer.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('Retiro/transferencia no encontrado.');
    }
    return this.prisma.cashTransfer.delete({ where: { id } });
  }
}
