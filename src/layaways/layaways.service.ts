import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { LayawayStatus, PaymentMethod, Prisma } from '@prisma/client';
import { assertNequiAccount } from '../common/constants/payment-method';
import { PrismaService } from '../prisma/prisma.service';
import {
  AddLayawayPaymentDto,
  CancelLayawayDto,
  CompleteLayawayDto,
  CreateLayawayDto,
  LayawayFilterQueryDto,
} from './dto/layaway.dto';

@Injectable()
export class LayawaysService {
  constructor(private readonly prisma: PrismaService) {}

  private mapLayaway<
    T extends {
      totalAmount: Prisma.Decimal;
      paidAmount: Prisma.Decimal;
      refundedAmount: Prisma.Decimal;
      items: Array<{
        agreedUnitPrice: Prisma.Decimal;
        unitCostSnapshot: Prisma.Decimal;
      }>;
      payments: Array<{
        amount: Prisma.Decimal;
      }>;
    },
  >(layaway: T) {
    const totalAmount = Number(layaway.totalAmount);
    const paidAmount = Number(layaway.paidAmount);
    return {
      ...layaway,
      totalAmount,
      paidAmount,
      pendingBalance: Math.max(0, totalAmount - paidAmount),
      refundedAmount: Number(layaway.refundedAmount),
      items: layaway.items.map((item) => ({
        ...item,
        agreedUnitPrice: Number(item.agreedUnitPrice),
        unitCostSnapshot: Number(item.unitCostSnapshot),
      })),
      payments: layaway.payments.map((p) => ({
        ...p,
        amount: Number(p.amount),
      })),
    };
  }

  async findAll(query: LayawayFilterQueryDto) {
    const layaways = await this.prisma.layaway.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.search
          ? {
              OR: [
                {
                  customerName: {
                    contains: query.search.trim(),
                    mode: 'insensitive',
                  },
                },
                {
                  customerPhone: {
                    contains: query.search.trim(),
                    mode: 'insensitive',
                  },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      include: {
        items: {
          include: {
            productVariant: {
              include: {
                product: { include: { brand: true, category: true } },
              },
            },
          },
        },
        payments: {
          orderBy: { paidAt: 'asc' },
        },
        sale: { select: { id: true, saleDate: true } },
      },
    });

    return layaways.map((l) => this.mapLayaway(l));
  }

  async getSummary() {
    const activeLayaways = await this.prisma.layaway.findMany({
      where: { status: LayawayStatus.ACTIVO },
      include: {
        items: { select: { quantity: true } },
        payments: true,
      },
    });

    let totalHeldAmount = 0;
    let totalPendingBalance = 0;
    let totalReservedItems = 0;
    const heldByPaymentMethod: Record<'EFECTIVO' | 'TARJETA' | 'NEQUI', number> = {
      EFECTIVO: 0,
      TARJETA: 0,
      NEQUI: 0,
    };

    for (const l of activeLayaways) {
      const total = Number(l.totalAmount);
      const paid = Number(l.paidAmount);
      totalHeldAmount += paid;
      totalPendingBalance += Math.max(0, total - paid);
      totalReservedItems += l.items.reduce((sum, i) => sum + i.quantity, 0);
      for (const p of l.payments) {
        if (
          p.paymentMethod === PaymentMethod.EFECTIVO ||
          p.paymentMethod === PaymentMethod.TARJETA ||
          p.paymentMethod === PaymentMethod.NEQUI
        ) {
          heldByPaymentMethod[p.paymentMethod] += Number(p.amount);
        }
      }
    }

    return {
      activeCount: activeLayaways.length,
      totalHeldAmount,
      totalPendingBalance,
      totalReservedItems,
      heldByPaymentMethod,
    };
  }

  private resolvePaymentEntries(
    amount: number,
    paymentMethod: PaymentMethod | undefined,
    nequiAccount: string | undefined,
    splits:
      | Array<{
          amount: number;
          paymentMethod: string;
          nequiAccount?: string;
        }>
      | undefined,
    paidAt: Date,
    notes: string | null,
  ) {
    if (paymentMethod === PaymentMethod.MIXTO) {
      if (!splits || splits.length < 2) {
        throw new BadRequestException(
          'Para pago mixto debes agregar al menos dos partes de pago.',
        );
      }
      const sum = splits.reduce((acc, s) => acc + Number(s.amount), 0);
      if (Math.abs(sum - amount) > 0.5) {
        throw new BadRequestException(
          `La suma del abono mixto ($${sum}) debe coincidir con el monto del abono ($${amount}).`,
        );
      }
      return splits.map((s) => ({
        amount: new Prisma.Decimal(s.amount),
        paymentMethod: s.paymentMethod as PaymentMethod,
        nequiAccount: assertNequiAccount(s.paymentMethod, s.nequiAccount),
        paidAt,
        notes,
      }));
    }

    if (!paymentMethod) {
      throw new BadRequestException(
        'Debes indicar el método de pago para el abono.',
      );
    }

    return [
      {
        amount: new Prisma.Decimal(amount),
        paymentMethod,
        nequiAccount: assertNequiAccount(paymentMethod, nequiAccount),
        paidAt,
        notes,
      },
    ];
  }

  async create(dto: CreateLayawayDto) {
    const initialPayment = dto.initialPayment ?? 0;

    const initialPaymentEntries =
      initialPayment > 0
        ? this.resolvePaymentEntries(
            initialPayment,
            dto.paymentMethod,
            dto.nequiAccount,
            dto.initialPayments,
            new Date(),
            'Abono inicial',
          )
        : [];

    const totalAmount = dto.items.reduce(
      (sum, item) => sum + Number(item.agreedUnitPrice) * item.quantity,
      0,
    );

    if (initialPayment > totalAmount) {
      throw new BadRequestException(
        'El abono inicial no puede ser mayor al total del apartado.',
      );
    }

    const created = await this.prisma.$transaction(
      async (tx) => {
        const layawayItems: Array<{
          productVariantId: string;
          quantity: number;
          agreedUnitPrice: Prisma.Decimal;
          unitCostSnapshot: Prisma.Decimal;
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

          const reserved = await tx.productVariant.updateMany({
            where: {
              id: item.productVariantId,
              active: true,
              stock: { gte: item.quantity },
            },
            data: {
              stock: { decrement: item.quantity },
              reservedStock: { increment: item.quantity },
            },
          });

          if (reserved.count === 0) {
            throw new ConflictException(
              `Stock insuficiente para apartar "${variant.product.name}" (Talla ${variant.size}). Disponible: ${variant.stock}.`,
            );
          }

          layawayItems.push({
            productVariantId: variant.id,
            quantity: item.quantity,
            agreedUnitPrice: new Prisma.Decimal(item.agreedUnitPrice),
            unitCostSnapshot: variant.purchasePrice,
          });
        }

        return tx.layaway.create({
          data: {
            customerName: dto.customerName.trim(),
            customerPhone: dto.customerPhone?.trim() || null,
            totalAmount: new Prisma.Decimal(totalAmount),
            paidAmount: new Prisma.Decimal(initialPayment),
            status: LayawayStatus.ACTIVO,
            expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
            notes: dto.notes?.trim() || null,
            items: { create: layawayItems },
            ...(initialPaymentEntries.length > 0
              ? { payments: { create: initialPaymentEntries } }
              : {}),
          },
          include: {
            items: {
              include: {
                productVariant: {
                  include: {
                    product: { include: { brand: true, category: true } },
                  },
                },
              },
            },
            payments: { orderBy: { paidAt: 'asc' } },
          },
        });
      },
      { maxWait: 10000, timeout: 30000 },
    );

    return this.mapLayaway(created);
  }

  async addPayment(id: string, dto: AddLayawayPaymentDto) {
    const entries = this.resolvePaymentEntries(
      dto.amount,
      dto.paymentMethod,
      dto.nequiAccount,
      dto.payments,
      dto.paidAt ? new Date(dto.paidAt) : new Date(),
      dto.notes?.trim() || null,
    );

    const updated = await this.prisma.$transaction(
      async (tx) => {
        const layaway = await tx.layaway.findUnique({ where: { id } });
        if (!layaway) {
          throw new NotFoundException('Apartado no encontrado.');
        }
        if (layaway.status !== LayawayStatus.ACTIVO) {
          throw new BadRequestException(
            'Solo se pueden registrar abonos en apartados activos.',
          );
        }

        const total = Number(layaway.totalAmount);
        const currentPaid = Number(layaway.paidAmount);
        const nextPaid = currentPaid + Number(dto.amount);

        if (nextPaid > total + 0.001) {
          throw new BadRequestException(
            `El abono ($${dto.amount}) supera el saldo pendiente ($${Math.max(0, total - currentPaid)}).`,
          );
        }

        for (const entry of entries) {
          await tx.layawayPayment.create({
            data: { layawayId: id, ...entry },
          });
        }

        return tx.layaway.update({
          where: { id },
          data: { paidAmount: new Prisma.Decimal(nextPaid) },
          include: {
            items: {
              include: {
                productVariant: {
                  include: {
                    product: { include: { brand: true, category: true } },
                  },
                },
              },
            },
            payments: { orderBy: { paidAt: 'asc' } },
          },
        });
      },
      { maxWait: 10000, timeout: 30000 },
    );

    return this.mapLayaway(updated);
  }

  async complete(id: string, dto: CompleteLayawayDto = {}) {
    const finalEntries = dto.finalPayment
      ? this.resolvePaymentEntries(
          dto.finalPayment.amount,
          dto.finalPayment.paymentMethod,
          dto.finalPayment.nequiAccount,
          dto.finalPayment.payments,
          dto.finalPayment.paidAt
            ? new Date(dto.finalPayment.paidAt)
            : new Date(),
          dto.finalPayment.notes?.trim() || 'Pago final de retiro',
        )
      : [];

    const completed = await this.prisma.$transaction(
      async (tx) => {
        const layaway = await tx.layaway.findUnique({
          where: { id },
          include: {
            items: true,
            payments: { orderBy: { paidAt: 'asc' } },
          },
        });

        if (!layaway) {
          throw new NotFoundException('Apartado no encontrado.');
        }
        if (layaway.status !== LayawayStatus.ACTIVO) {
          throw new BadRequestException(
            'Este apartado no se encuentra activo para retiro.',
          );
        }

        let currentPaid = Number(layaway.paidAmount);
        const totalAmount = Number(layaway.totalAmount);
        const allPayments = [...layaway.payments];

        if (dto.finalPayment) {
          const finalAmount = Number(dto.finalPayment.amount);
          if (currentPaid + finalAmount > totalAmount + 0.001) {
            throw new BadRequestException(
              'El abono final supera el saldo pendiente del apartado.',
            );
          }
          for (const entry of finalEntries) {
            const createdPayment = await tx.layawayPayment.create({
              data: { layawayId: id, ...entry },
            });
            allPayments.push(createdPayment);
          }
          currentPaid += finalAmount;
        }

      if (currentPaid < totalAmount - 0.01) {
        throw new BadRequestException(
          `El apartado aún tiene un saldo pendiente de $${totalAmount - currentPaid}. Registra el abono restante para poder retirarlo.`,
        );
      }

      // Descontar reservedStock atómicamente al entregar las prendas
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

      for (const item of layaway.items) {
        const updatedReserved = await tx.productVariant.updateMany({
          where: {
            id: item.productVariantId,
            reservedStock: { gte: item.quantity },
          },
          data: {
            reservedStock: { decrement: item.quantity },
          },
        });

        if (updatedReserved.count === 0) {
          throw new ConflictException(
            'Inconsistencia de inventario reservado al intentar retirar el apartado.',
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

        const unitSale = Number(item.agreedUnitPrice);
        const unitCost = Number(item.unitCostSnapshot);
        const subtotal = unitSale * item.quantity;
        const itemCost = unitCost * item.quantity;
        const profit = subtotal - itemCost;

        totalCost += itemCost;
        totalProfit += profit;

        saleItems.push({
          productVariantId: item.productVariantId,
          quantity: item.quantity,
          unitSalePrice: new Prisma.Decimal(unitSale),
          unitCost: new Prisma.Decimal(unitCost),
          subtotal: new Prisma.Decimal(subtotal),
          profit: new Prisma.Decimal(profit),
        });
      }

      // Determinar método de pago de la venta convertida (MIXTO si hubo métodos/cuentas distintos)
      let salePaymentMethod: PaymentMethod = PaymentMethod.EFECTIVO;
      let saleNequiAccount: string | null = null;

      if (allPayments.length > 0) {
        const distinctMethods = new Set(allPayments.map((p) => p.paymentMethod));
        const distinctNequis = new Set(
          allPayments.map((p) => p.nequiAccount || ''),
        );
        if (distinctMethods.size === 1) {
          const singleMethod = allPayments[0].paymentMethod;
          if (singleMethod === PaymentMethod.NEQUI && distinctNequis.size > 1) {
            salePaymentMethod = PaymentMethod.MIXTO;
          } else {
            salePaymentMethod = singleMethod;
            saleNequiAccount =
              singleMethod === PaymentMethod.NEQUI
                ? allPayments[0].nequiAccount
                : null;
          }
        } else {
          salePaymentMethod = PaymentMethod.MIXTO;
        }
      }

      const now = new Date();

      await tx.sale.create({
        data: {
          saleDate: now,
          totalAmount: new Prisma.Decimal(totalAmount),
          totalCost: new Prisma.Decimal(totalCost),
          totalProfit: new Prisma.Decimal(totalProfit),
          paymentMethod: salePaymentMethod,
          nequiAccount: saleNequiAccount,
          layawayId: id,
          notes:
            dto.notes?.trim() ||
            `Retiro de apartado - Cliente: ${layaway.customerName}`,
          items: { create: saleItems },
        },
      });

      return tx.layaway.update({
        where: { id },
        data: {
          paidAmount: new Prisma.Decimal(currentPaid),
          status: LayawayStatus.RETIRADO,
          completedAt: now,
        },
        include: {
          items: {
            include: {
              productVariant: {
                include: {
                  product: { include: { brand: true, category: true } },
                },
              },
            },
          },
          payments: { orderBy: { paidAt: 'asc' } },
          sale: { select: { id: true, saleDate: true } },
        },
      });
    }, { maxWait: 10000, timeout: 30000 });

    return this.mapLayaway(completed);
  }

  async cancel(id: string, dto: CancelLayawayDto) {
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const layaway = await tx.layaway.findUnique({
        where: { id },
        include: { items: true },
      });

      if (!layaway) {
        throw new NotFoundException('Apartado no encontrado.');
      }
      if (layaway.status !== LayawayStatus.ACTIVO) {
        throw new BadRequestException(
          'Solo se pueden cancelar apartados activos.',
        );
      }

      const paidAmount = Number(layaway.paidAmount);
      let refundMethod: PaymentMethod | null = null;
      let refundNequi: string | null = null;

      if (dto.refunded && paidAmount > 0) {
        if (!dto.refundMethod) {
          throw new BadRequestException(
            'Debes indicar el método con el que se devolvió el dinero abonado.',
          );
        }
        refundNequi = assertNequiAccount(
          dto.refundMethod,
          dto.refundNequiAccount,
        );
        refundMethod = dto.refundMethod as PaymentMethod;
      }

      for (const item of layaway.items) {
        const released = await tx.productVariant.updateMany({
          where: {
            id: item.productVariantId,
            reservedStock: { gte: item.quantity },
          },
          data: {
            reservedStock: { decrement: item.quantity },
            stock: { increment: item.quantity },
            active: true,
          },
        });

        if (released.count === 0) {
          throw new ConflictException(
            'Inconsistencia al liberar el stock reservado del apartado.',
          );
        }
      }

      const now = new Date();
      return tx.layaway.update({
        where: { id },
        data: {
          status: LayawayStatus.CANCELADO,
          cancelledAt: now,
          refunded: dto.refunded && paidAmount > 0,
          refundedAmount: new Prisma.Decimal(
            dto.refunded && paidAmount > 0 ? paidAmount : 0,
          ),
          refundMethod,
          refundNequiAccount: refundNequi,
          refundedAt: dto.refunded && paidAmount > 0 ? now : null,
          notes: dto.notes?.trim()
            ? `${layaway.notes ? `${layaway.notes} | ` : ''}Cancelado: ${dto.notes.trim()}`
            : layaway.notes,
        },
        include: {
          items: {
            include: {
              productVariant: {
                include: {
                  product: { include: { brand: true, category: true } },
                },
              },
            },
          },
          payments: { orderBy: { paidAt: 'asc' } },
        },
      });
    });

    return this.mapLayaway(cancelled);
  }
}
