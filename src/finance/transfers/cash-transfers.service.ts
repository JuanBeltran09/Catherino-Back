import { Injectable, NotFoundException } from '@nestjs/common';
import { PaymentMethod, Prisma } from '@prisma/client';
import { DateRangeQueryDto } from '../../common/dto/date-range.dto';
import { resolveDateRange } from '../../common/utils/date-range.util';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCashTransferDto } from './dto/cash-transfer.dto';

@Injectable()
export class CashTransfersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: DateRangeQueryDto) {
    const { start, end } = resolveDateRange(query);
    const rows = await this.prisma.cashTransfer.findMany({
      where: { date: { gte: start, lte: end } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
  }

  async create(dto: CreateCashTransferDto) {
    const created = await this.prisma.cashTransfer.create({
      data: {
        amount: new Prisma.Decimal(dto.amount),
        fromMethod: PaymentMethod.NEQUI,
        fromNequiAccount: dto.fromNequiAccount.trim(),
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
