import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PaymentMethod, Prisma } from '@prisma/client';
import { assertNequiAccount } from '../common/constants/payment-method';
import { resolveDateRange } from '../common/utils/date-range.util';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSaleDto, SalesFilterQueryDto } from './dto/sale.dto';

@Injectable()
export class SalesService {
  constructor(private readonly prisma: PrismaService) {}

  private mapSale<
    T extends {
      totalAmount: Prisma.Decimal;
      totalCost: Prisma.Decimal;
      totalProfit: Prisma.Decimal;
      payments?: Array<{
        id: string;
        amount: Prisma.Decimal;
        paymentMethod: PaymentMethod;
        nequiAccount: string | null;
      }>;
      items: Array<{
        unitSalePrice: Prisma.Decimal;
        unitCost: Prisma.Decimal;
        subtotal: Prisma.Decimal;
        profit: Prisma.Decimal;
        productVariant?: {
          purchasePrice: Prisma.Decimal;
          minSalePrice: Prisma.Decimal | null;
          salePrice: Prisma.Decimal | null;
        };
      }>;
    },
  >(sale: T) {
    return {
      ...sale,
      totalAmount: Number(sale.totalAmount),
      totalCost: Number(sale.totalCost),
      totalProfit: Number(sale.totalProfit),
      payments: (sale.payments ?? []).map((p) => ({
        ...p,
        amount: Number(p.amount),
      })),
      items: sale.items.map((item) => ({
        ...item,
        unitSalePrice: Number(item.unitSalePrice),
        unitCost: Number(item.unitCost),
        subtotal: Number(item.subtotal),
        profit: Number(item.profit),
        ...(item.productVariant
          ? {
              productVariant: {
                ...item.productVariant,
                purchasePrice: Number(item.productVariant.purchasePrice),
                minSalePrice:
                  item.productVariant.minSalePrice !== null
                    ? Number(item.productVariant.minSalePrice)
                    : null,
                salePrice:
                  item.productVariant.salePrice !== null
                    ? Number(item.productVariant.salePrice)
                    : null,
              },
            }
          : {}),
      })),
    };
  }

  async findAll(query: SalesFilterQueryDto) {
    const { start, end } = resolveDateRange(query);
    const includeCancelled = query.includeCancelled === 'true';

    const sales = await this.prisma.sale.findMany({
      where: {
        saleDate: { gte: start, lte: end },
        ...(includeCancelled ? {} : { cancelled: false }),
        ...(query.paymentMethod ? { paymentMethod: query.paymentMethod } : {}),
        ...(query.nequiAccount
          ? {
              OR: [
                {
                  nequiAccount: {
                    contains: query.nequiAccount.trim(),
                    mode: 'insensitive',
                  },
                },
                {
                  payments: {
                    some: {
                      nequiAccount: {
                        contains: query.nequiAccount.trim(),
                        mode: 'insensitive',
                      },
                    },
                  },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ saleDate: 'desc' }, { createdAt: 'desc' }],
      include: {
        layaway: { select: { id: true, customerName: true } },
        payments: true,
        items: {
          include: {
            productVariant: {
              include: {
                product: { include: { brand: true, category: true } },
              },
            },
          },
        },
      },
    });

    return sales.map((s) => this.mapSale(s));
  }

  async getNequiAccounts(): Promise<string[]> {
    const [salesAccounts, salePaymentAccounts, layawayAccounts, expenseAccounts] =
      await Promise.all([
        this.prisma.sale.findMany({
          where: { nequiAccount: { not: null } },
          select: { nequiAccount: true },
          distinct: ['nequiAccount'],
        }),
        this.prisma.salePayment.findMany({
          where: { nequiAccount: { not: null } },
          select: { nequiAccount: true },
          distinct: ['nequiAccount'],
        }),
        this.prisma.layawayPayment.findMany({
          where: { nequiAccount: { not: null } },
          select: { nequiAccount: true },
          distinct: ['nequiAccount'],
        }),
        this.prisma.expense.findMany({
          where: { nequiAccount: { not: null } },
          select: { nequiAccount: true },
          distinct: ['nequiAccount'],
        }),
      ]);

    const set = new Set<string>();
    for (const row of [
      ...salesAccounts,
      ...salePaymentAccounts,
      ...layawayAccounts,
      ...expenseAccounts,
    ]) {
      if (row.nequiAccount?.trim()) {
        set.add(row.nequiAccount.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  async create(dto: CreateSaleDto) {
    let normalizedNequi: string | null = null;
    let normalizedSplits: Array<{
      amount: Prisma.Decimal;
      paymentMethod: PaymentMethod;
      nequiAccount: string | null;
    }> = [];

    if (dto.paymentMethod === PaymentMethod.MIXTO) {
      if (!dto.payments || dto.payments.length < 2) {
        throw new BadRequestException(
          'Para pago mixto debes agregar al menos dos partes de pago.',
        );
      }
      normalizedSplits = dto.payments.map((split) => ({
        amount: new Prisma.Decimal(split.amount),
        paymentMethod: split.paymentMethod as PaymentMethod,
        nequiAccount: assertNequiAccount(
          split.paymentMethod,
          split.nequiAccount,
        ),
      }));
    } else {
      normalizedNequi = assertNequiAccount(
        dto.paymentMethod,
        dto.nequiAccount,
      );
    }

    const created = await this.prisma.$transaction(
      async (tx) => {
        let totalAmount = 0;
        let totalCost = 0;
        let totalProfit = 0;

        const saleItems: Array<{
          productVariantId: string;
          quantity: number;
          unitSalePrice: Prisma.Decimal;
          unitCost: Prisma.Decimal;
          subtotal: Prisma.Decimal;
          profit: Prisma.Decimal;
        }> = [];

        for (const item of dto.items) {
          const variant = await tx.productVariant.findUnique({
            where: { id: item.productVariantId },
            include: { product: true },
          });
          if (!variant || !variant.active || !variant.product.active) {
            throw new NotFoundException(
              'La variante de producto seleccionada no existe o está inactiva.',
            );
          }

          const decremented = await tx.productVariant.updateMany({
            where: {
              id: item.productVariantId,
              active: true,
              stock: { gte: item.quantity },
            },
            data: {
              stock: { decrement: item.quantity },
            },
          });

          if (decremented.count === 0) {
            throw new ConflictException(
              `Stock insuficiente para "${variant.product.name}" (Talla ${variant.size}). Disponible: ${variant.stock}.`,
            );
          }

          const unitCostNum = Number(variant.purchasePrice);
          const subtotalNum = Number(item.unitSalePrice) * item.quantity;
          const itemCostNum = unitCostNum * item.quantity;
          const profitNum = subtotalNum - itemCostNum;

          totalAmount += subtotalNum;
          totalCost += itemCostNum;
          totalProfit += profitNum;

          saleItems.push({
            productVariantId: variant.id,
            quantity: item.quantity,
            unitSalePrice: new Prisma.Decimal(item.unitSalePrice),
            unitCost: new Prisma.Decimal(unitCostNum),
            subtotal: new Prisma.Decimal(subtotalNum),
            profit: new Prisma.Decimal(profitNum),
          });
        }

        if (dto.paymentMethod === PaymentMethod.MIXTO) {
          const splitsSum = (dto.payments ?? []).reduce(
            (sum, p) => sum + Number(p.amount),
            0,
          );
          if (Math.abs(splitsSum - totalAmount) > 0.5) {
            throw new BadRequestException(
              `La suma del pago mixto ($${splitsSum}) debe coincidir con el total de la venta ($${totalAmount}).`,
            );
          }
        } else {
          normalizedSplits = [
            {
              amount: new Prisma.Decimal(totalAmount),
              paymentMethod: dto.paymentMethod,
              nequiAccount: normalizedNequi,
            },
          ];
        }

        return tx.sale.create({
          data: {
            saleDate: dto.saleDate ? new Date(dto.saleDate) : new Date(),
            totalAmount: new Prisma.Decimal(totalAmount),
            totalCost: new Prisma.Decimal(totalCost),
            totalProfit: new Prisma.Decimal(totalProfit),
            paymentMethod: dto.paymentMethod,
            nequiAccount: normalizedNequi,
            notes: dto.notes?.trim() || null,
            items: { create: saleItems },
            payments: { create: normalizedSplits },
          },
          include: {
            payments: true,
            items: {
              include: {
                productVariant: {
                  include: {
                    product: { include: { brand: true, category: true } },
                  },
                },
              },
            },
          },
        });
      },
      { maxWait: 10000, timeout: 30000 },
    );

    return this.mapSale(created);
  }

  async cancel(id: string) {
    const existing = await this.prisma.sale.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!existing) {
      throw new NotFoundException('Venta no encontrada.');
    }
    if (existing.cancelled) {
      throw new BadRequestException('Esta venta ya fue anulada.');
    }
    if (existing.layawayId) {
      throw new BadRequestException(
        'Las ventas generadas desde un apartado retirado no se pueden anular directamente desde aquí.',
      );
    }

    const cancelled = await this.prisma.$transaction(
      async (tx) => {
        for (const item of existing.items) {
          await tx.productVariant.update({
            where: { id: item.productVariantId },
            data: {
              stock: { increment: item.quantity },
              active: true,
            },
          });
        }

        return tx.sale.update({
          where: { id },
          data: {
            cancelled: true,
            cancelledAt: new Date(),
          },
          include: {
            payments: true,
            items: {
              include: {
                productVariant: {
                  include: {
                    product: { include: { brand: true, category: true } },
                  },
                },
              },
            },
          },
        });
      },
      { maxWait: 10000, timeout: 30000 },
    );

    return this.mapSale(cancelled);
  }
}
