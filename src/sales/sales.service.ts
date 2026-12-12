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
import {
  CreateSaleDto,
  SalesFilterQueryDto,
  UpdateSaleDto,
} from './dto/sale.dto';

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

  private async computeNequiSettlementMap(): Promise<
    Map<
      string,
      {
        status: 'SETTLED' | 'PARTIAL' | 'PENDING';
        settledAmount: number;
        totalNequiAmount: number;
      }
    >
  > {
    const [allSales, nequiExpenses, nequiTransfers] = await Promise.all([
      this.prisma.sale.findMany({
        where: { cancelled: false },
        orderBy: [{ saleDate: 'asc' }, { createdAt: 'asc' }],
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

    // Total ya entregado/gastado históricamente por cuenta Nequi
    const deliveredBudget = new Map<string, number>();
    const addBudget = (raw: string | null | undefined, amt: number) => {
      const key = (raw?.trim() || 'Nequi sin especificar').toLowerCase();
      deliveredBudget.set(key, (deliveredBudget.get(key) ?? 0) + amt);
    };

    for (const exp of nequiExpenses) {
      addBudget(exp.nequiAccount, Number(exp.amount));
    }
    for (const tr of nequiTransfers) {
      addBudget(tr.fromNequiAccount, Number(tr.amount));
    }

    const result = new Map<
      string,
      {
        status: 'SETTLED' | 'PARTIAL' | 'PENDING';
        settledAmount: number;
        totalNequiAmount: number;
      }
    >();

    // Asignación FIFO cronológica (sin modificar las ventas en BD)
    for (const sale of allSales) {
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

      const nequiLines = lines.filter(
        (l) => l.paymentMethod === PaymentMethod.NEQUI && l.amount > 0,
      );
      if (nequiLines.length === 0) continue;

      let totalNequiAmount = 0;
      let settledAmount = 0;

      for (const line of nequiLines) {
        totalNequiAmount += line.amount;
        const key = (
          line.nequiAccount?.trim() || 'Nequi sin especificar'
        ).toLowerCase();
        const available = deliveredBudget.get(key) ?? 0;
        const applied = Math.min(available, line.amount);
        if (applied > 0) {
          settledAmount += applied;
          deliveredBudget.set(key, available - applied);
        }
      }

      const status: 'SETTLED' | 'PARTIAL' | 'PENDING' =
        settledAmount >= totalNequiAmount - 0.5
          ? 'SETTLED'
          : settledAmount > 0.5
            ? 'PARTIAL'
            : 'PENDING';

      result.set(sale.id, {
        status,
        settledAmount: Math.round(settledAmount),
        totalNequiAmount: Math.round(totalNequiAmount),
      });
    }

    return result;
  }

  async findAll(query: SalesFilterQueryDto) {
    const { start, end } = resolveDateRange(query);
    const includeCancelled = query.includeCancelled === 'true';

    const [sales, settlementMap] = await Promise.all([
      this.prisma.sale.findMany({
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
      }),
      this.computeNequiSettlementMap(),
    ]);

    return sales.map((s) => ({
      ...this.mapSale(s),
      nequiSettlement: settlementMap.get(s.id) ?? null,
    }));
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

  private async assertNequiReductionAllowed(
    tx: Prisma.TransactionClient,
    oldNequiByAccount: Map<string, number>,
    newNequiByAccount: Map<string, number>,
  ) {
    const reductions = new Map<string, { label: string; amount: number }>();
    for (const [key, oldAmt] of oldNequiByAccount.entries()) {
      const newAmt = newNequiByAccount.get(key) ?? 0;
      const diff = oldAmt - newAmt;
      if (diff > 0.01) {
        reductions.set(key, { label: key, amount: diff });
      }
    }
    if (reductions.size === 0) return;

    const [sales, expenses, transfers] = await Promise.all([
      tx.sale.findMany({
        where: { cancelled: false },
        include: {
          payments: true,
          layaway: { include: { payments: true } },
        },
      }),
      tx.expense.findMany({
        where: { paymentMethod: PaymentMethod.NEQUI },
        select: { nequiAccount: true, amount: true },
      }),
      tx.cashTransfer.findMany({
        where: { fromMethod: PaymentMethod.NEQUI },
        select: { fromNequiAccount: true, amount: true },
      }),
    ]);

    const balanceByKey = new Map<string, number>();
    const displayByKey = new Map<string, string>();
    const addBalance = (raw: string | null | undefined, delta: number) => {
      const label = raw?.trim() || 'Nequi sin especificar';
      const key = label.toLowerCase();
      if (!displayByKey.has(key)) displayByKey.set(key, label);
      balanceByKey.set(key, (balanceByKey.get(key) ?? 0) + delta);
    };

    for (const s of sales) {
      const lines =
        s.layawayId && s.layaway?.payments && s.layaway.payments.length > 0
          ? s.layaway.payments.map((p) => ({
              amount: Number(p.amount),
              paymentMethod: p.paymentMethod,
              nequiAccount: p.nequiAccount,
            }))
          : s.payments && s.payments.length > 0
            ? s.payments.map((p) => ({
                amount: Number(p.amount),
                paymentMethod: p.paymentMethod,
                nequiAccount: p.nequiAccount,
              }))
            : [
                {
                  amount: Number(s.totalAmount),
                  paymentMethod: s.paymentMethod,
                  nequiAccount: s.nequiAccount,
                },
              ];

      for (const line of lines) {
        if (line.paymentMethod === PaymentMethod.NEQUI) {
          addBalance(line.nequiAccount, line.amount);
        }
      }
    }

    for (const exp of expenses) {
      addBalance(exp.nequiAccount, -Number(exp.amount));
    }
    for (const tr of transfers) {
      addBalance(tr.fromNequiAccount, -Number(tr.amount));
    }

    for (const [key, red] of reductions.entries()) {
      const currentBalance = balanceByKey.get(key) ?? 0;
      if (currentBalance - red.amount < -0.01) {
        const display = displayByKey.get(key) ?? red.label;
        throw new ConflictException(
          `No puedes quitar o reducir $${Math.round(red.amount).toLocaleString('es-CO')} de "${display}" porque ese dinero ya fue retirado a efectivo o gastado (saldo disponible actual: $${Math.max(0, Math.round(currentBalance)).toLocaleString('es-CO')}). Primero deshaz el retiro en Reportes o conserva ese monto en Nequi usando pago Mixto.`,
        );
      }
    }
  }

  private collectNequiMap(
    lines: Array<{
      amount: number;
      paymentMethod: PaymentMethod;
      nequiAccount: string | null;
    }>,
  ): Map<string, number> {
    const map = new Map<string, number>();
    for (const line of lines) {
      if (line.paymentMethod === PaymentMethod.NEQUI && line.amount > 0) {
        const key = (
          line.nequiAccount?.trim() || 'Nequi sin especificar'
        ).toLowerCase();
        map.set(key, (map.get(key) ?? 0) + line.amount);
      }
    }
    return map;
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

          // Ocultar automáticamente si la variante quedó en 0 disponible y 0 apartado
          await tx.productVariant.updateMany({
            where: {
              id: item.productVariantId,
              stock: 0,
              reservedStock: 0,
              active: true,
            },
            data: { active: false },
          });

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

  async update(id: string, dto: UpdateSaleDto) {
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

    const updated = await this.prisma.$transaction(
      async (tx) => {
        const existing = await tx.sale.findUnique({
          where: { id },
          include: { items: true, payments: true },
        });
        if (!existing) {
          throw new NotFoundException('Venta no encontrada.');
        }
        if (existing.cancelled) {
          throw new BadRequestException(
            'No se puede editar una venta que ya fue anulada.',
          );
        }
        if (existing.layawayId) {
          throw new BadRequestException(
            'Las ventas generadas desde un apartado retirado no se pueden editar aquí.',
          );
        }

        // Mapear cantidades y costos congelados originales por variante
        const oldQtyByVariant = new Map<string, number>();
        const oldUnitCostByVariant = new Map<string, number>();
        for (const oldItem of existing.items) {
          oldQtyByVariant.set(
            oldItem.productVariantId,
            (oldQtyByVariant.get(oldItem.productVariantId) ?? 0) +
              oldItem.quantity,
          );
          oldUnitCostByVariant.set(
            oldItem.productVariantId,
            Number(oldItem.unitCost),
          );
        }

        const newQtyByVariant = new Map<string, number>();
        for (const item of dto.items) {
          newQtyByVariant.set(
            item.productVariantId,
            (newQtyByVariant.get(item.productVariantId) ?? 0) + item.quantity,
          );
        }

        // Reconciliar deltas de stock atómicamente
        const allVariantIds = new Set([
          ...oldQtyByVariant.keys(),
          ...newQtyByVariant.keys(),
        ]);

        const variantCache = new Map<
          string,
          {
            id: string;
            size: string;
            stock: number;
            active: boolean;
            purchasePrice: Prisma.Decimal;
            product: { id: string; name: string; active: boolean };
          }
        >();

        for (const variantId of allVariantIds) {
          const oldQty = oldQtyByVariant.get(variantId) ?? 0;
          const newQty = newQtyByVariant.get(variantId) ?? 0;
          const delta = newQty - oldQty;

          const variant = await tx.productVariant.findUnique({
            where: { id: variantId },
            include: { product: true },
          });
          if (!variant) {
            throw new NotFoundException(
              'Una de las variantes seleccionadas no existe.',
            );
          }
          variantCache.set(variantId, variant);

          if (delta > 0) {
            if (!variant.active || !variant.product.active) {
              throw new NotFoundException(
                `La variante "${variant.product.name}" (Talla ${variant.size}) está inactiva.`,
              );
            }
            const dec = await tx.productVariant.updateMany({
              where: { id: variantId, active: true, stock: { gte: delta } },
              data: { stock: { decrement: delta } },
            });
            if (dec.count === 0) {
              throw new ConflictException(
                `Stock insuficiente para "${variant.product.name}" (Talla ${variant.size}). Disponible: ${variant.stock}.`,
              );
            }
            await tx.productVariant.updateMany({
              where: {
                id: variantId,
                stock: 0,
                reservedStock: 0,
                active: true,
              },
              data: { active: false },
            });
          } else if (delta < 0) {
            await tx.productVariant.update({
              where: { id: variantId },
              data: { stock: { increment: Math.abs(delta) }, active: true },
            });
          }
        }

        let totalAmount = 0;
        let totalCost = 0;
        let totalProfit = 0;

        const newSaleItems: Array<{
          productVariantId: string;
          quantity: number;
          unitSalePrice: Prisma.Decimal;
          unitCost: Prisma.Decimal;
          subtotal: Prisma.Decimal;
          profit: Prisma.Decimal;
        }> = [];

        for (const item of dto.items) {
          const variant = variantCache.get(item.productVariantId)!;
          // Preservar costo congelado original si la variante ya estaba en la venta
          const unitCostNum =
            oldUnitCostByVariant.get(item.productVariantId) ??
            Number(variant.purchasePrice);
          const subtotalNum = Number(item.unitSalePrice) * item.quantity;
          const itemCostNum = unitCostNum * item.quantity;
          const profitNum = subtotalNum - itemCostNum;

          totalAmount += subtotalNum;
          totalCost += itemCostNum;
          totalProfit += profitNum;

          newSaleItems.push({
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

        // Verificar que cambiar/reducir Nequi no deje ninguna cuenta Nequi en saldo negativo
        const oldPaymentLines =
          existing.payments && existing.payments.length > 0
            ? existing.payments.map((p) => ({
                amount: Number(p.amount),
                paymentMethod: p.paymentMethod,
                nequiAccount: p.nequiAccount,
              }))
            : [
                {
                  amount: Number(existing.totalAmount),
                  paymentMethod: existing.paymentMethod,
                  nequiAccount: existing.nequiAccount,
                },
              ];

        const newPaymentLines = normalizedSplits.map((p) => ({
          amount: Number(p.amount),
          paymentMethod: p.paymentMethod,
          nequiAccount: p.nequiAccount,
        }));

        await this.assertNequiReductionAllowed(
          tx,
          this.collectNequiMap(oldPaymentLines),
          this.collectNequiMap(newPaymentLines),
        );

        await tx.saleItem.deleteMany({ where: { saleId: id } });
        await tx.salePayment.deleteMany({ where: { saleId: id } });

        return tx.sale.update({
          where: { id },
          data: {
            ...(dto.saleDate ? { saleDate: new Date(dto.saleDate) } : {}),
            totalAmount: new Prisma.Decimal(totalAmount),
            totalCost: new Prisma.Decimal(totalCost),
            totalProfit: new Prisma.Decimal(totalProfit),
            paymentMethod: dto.paymentMethod,
            nequiAccount: normalizedNequi,
            notes: dto.notes?.trim() || null,
            items: { create: newSaleItems },
            payments: { create: normalizedSplits },
          },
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
      },
      { maxWait: 10000, timeout: 30000 },
    );

    return this.mapSale(updated);
  }

  async cancel(id: string) {
    const existing = await this.prisma.sale.findUnique({
      where: { id },
      include: { items: true, payments: true },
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
        const oldPaymentLines =
          existing.payments && existing.payments.length > 0
            ? existing.payments.map((p) => ({
                amount: Number(p.amount),
                paymentMethod: p.paymentMethod,
                nequiAccount: p.nequiAccount,
              }))
            : [
                {
                  amount: Number(existing.totalAmount),
                  paymentMethod: existing.paymentMethod,
                  nequiAccount: existing.nequiAccount,
                },
              ];

        await this.assertNequiReductionAllowed(
          tx,
          this.collectNequiMap(oldPaymentLines),
          new Map(),
        );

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
