import { Injectable } from '@nestjs/common';
import { LayawayStatus, PaymentMethod } from '@prisma/client';
import { DateRangeQueryDto } from '../../common/dto/date-range.dto';
import { resolveDateRange } from '../../common/utils/date-range.util';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(query: DateRangeQueryDto) {
    const { start, end } = resolveDateRange(query);

    const [
      salesInPeriod,
      layawayPaymentsInPeriod,
      expensesInPeriod,
      refundedLayawaysInPeriod,
      activeLayaways,
      transfersInPeriod,
    ] = await Promise.all([
      this.prisma.sale.findMany({
        where: {
          cancelled: false,
          saleDate: { gte: start, lte: end },
        },
        include: {
          payments: true,
          layaway: {
            include: {
              payments: true,
            },
          },
          items: {
            include: {
              productVariant: {
                include: {
                  product: {
                    select: {
                      id: true,
                      name: true,
                      code: true,
                      brand: { select: { name: true } },
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: { saleDate: 'asc' },
      }),
      this.prisma.layawayPayment.findMany({
        where: {
          paidAt: { gte: start, lte: end },
        },
        orderBy: { paidAt: 'asc' },
      }),
      this.prisma.expense.findMany({
        where: {
          date: { gte: start, lte: end },
        },
        orderBy: { date: 'asc' },
      }),
      this.prisma.layaway.findMany({
        where: {
          status: LayawayStatus.CANCELADO,
          refunded: true,
          refundedAt: { gte: start, lte: end },
        },
      }),
      this.prisma.layaway.findMany({
        where: { status: LayawayStatus.ACTIVO },
        include: { items: { select: { quantity: true } } },
      }),
      this.prisma.cashTransfer.findMany({
        where: { date: { gte: start, lte: end } },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);

    // 1. Ventas Devengadas y Ganancias
    let directSalesAmount = 0;
    let withdrawnLayawaysAmount = 0;
    let totalCostOfGoodsSold = 0;
    let grossProfit = 0;

    // 2. Flujo de Caja Real (SOLO ventas directas y gastos — SIN apartados)
    let directSalesCashIn = 0;
    const cashByMethod: Record<'EFECTIVO' | 'TARJETA' | 'NEQUI', number> = {
      EFECTIVO: 0,
      TARJETA: 0,
      NEQUI: 0,
    };
    const cashNequiMap = new Map<string, number>();

    const expensesByMethod: Record<'EFECTIVO' | 'TARJETA' | 'NEQUI', number> = {
      EFECTIVO: 0,
      TARJETA: 0,
      NEQUI: 0,
    };
    const expensesNequiMap = new Map<string, number>();

    // 3. Flujo de Apartados (separado del flujo de caja real)
    const layawayByMethod: Record<'EFECTIVO' | 'TARJETA' | 'NEQUI', number> = {
      EFECTIVO: 0,
      TARJETA: 0,
      NEQUI: 0,
    };
    const layawayNequiMap = new Map<string, number>();

    const topProductMap = new Map<
      string,
      {
        productId: string;
        name: string;
        code: string | null;
        brandName: string;
        unitsSold: number;
        revenue: number;
        profit: number;
      }
    >();

    const useMonthlyBucket = query.period === 'year';
    const trendMap = new Map<
      string,
      {
        label: string;
        accruedSales: number;
        grossProfit: number;
        cashIn: number;
        expenses: number;
      }
    >();

    const getBucketKey = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      if (useMonthlyBucket) return `${y}-${m}`;
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };

    const ensureTrend = (key: string) => {
      if (!trendMap.has(key)) {
        trendMap.set(key, {
          label: key,
          accruedSales: 0,
          grossProfit: 0,
          cashIn: 0,
          expenses: 0,
        });
      }
      return trendMap.get(key)!;
    };

    const addMapAmount = (
      map: Map<string, number>,
      accountRaw: string | null | undefined,
      amount: number,
    ) => {
      const account = accountRaw?.trim() || 'Nequi sin especificar';
      map.set(account, (map.get(account) ?? 0) + amount);
    };

    for (const sale of salesInPeriod) {
      const amount = Number(sale.totalAmount);
      const cost = Number(sale.totalCost);
      const profit = Number(sale.totalProfit);

      totalCostOfGoodsSold += cost;
      grossProfit += profit;

      const trend = ensureTrend(getBucketKey(sale.saleDate));
      trend.accruedSales += amount;
      trend.grossProfit += profit;

      if (sale.layawayId) {
        withdrawnLayawaysAmount += amount;
      } else {
        directSalesAmount += amount;
      }

      // Todo lo vendido en el período (ventas directas + apartados retirados ese día) entra al Flujo de Caja Real
      directSalesCashIn += amount;
      trend.cashIn += amount;

      const paymentLines =
        sale.layawayId && sale.layaway?.payments && sale.layaway.payments.length > 0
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
                  amount,
                  paymentMethod: sale.paymentMethod,
                  nequiAccount: sale.nequiAccount,
                },
              ];

      for (const line of paymentLines) {
        if (
          line.paymentMethod === PaymentMethod.EFECTIVO ||
          line.paymentMethod === PaymentMethod.TARJETA ||
          line.paymentMethod === PaymentMethod.NEQUI
        ) {
          cashByMethod[line.paymentMethod] += line.amount;
          if (line.paymentMethod === PaymentMethod.NEQUI) {
            addMapAmount(cashNequiMap, line.nequiAccount, line.amount);
          }
        }
      }

      for (const item of sale.items) {
        const prod = item.productVariant.product;
        const existing = topProductMap.get(prod.id) ?? {
          productId: prod.id,
          name: prod.name,
          code: prod.code,
          brandName: prod.brand.name,
          unitsSold: 0,
          revenue: 0,
          profit: 0,
        };
        existing.unitsSold += item.quantity;
        existing.revenue += Number(item.subtotal);
        existing.profit += Number(item.profit);
        topProductMap.set(prod.id, existing);
      }
    }

    let layawayPaymentsIn = 0;
    for (const lp of layawayPaymentsInPeriod) {
      const amount = Number(lp.amount);
      layawayPaymentsIn += amount;

      if (
        lp.paymentMethod === PaymentMethod.EFECTIVO ||
        lp.paymentMethod === PaymentMethod.TARJETA ||
        lp.paymentMethod === PaymentMethod.NEQUI
      ) {
        layawayByMethod[lp.paymentMethod] += amount;
        if (lp.paymentMethod === PaymentMethod.NEQUI) {
          addMapAmount(layawayNequiMap, lp.nequiAccount, amount);
        }
      }
    }

    let totalExpenses = 0;
    for (const exp of expensesInPeriod) {
      const amount = Number(exp.amount);
      totalExpenses += amount;
      const trend = ensureTrend(getBucketKey(exp.date));
      trend.expenses += amount;

      if (
        exp.paymentMethod === PaymentMethod.EFECTIVO ||
        exp.paymentMethod === PaymentMethod.TARJETA ||
        exp.paymentMethod === PaymentMethod.NEQUI
      ) {
        expensesByMethod[exp.paymentMethod] += amount;
        if (exp.paymentMethod === PaymentMethod.NEQUI) {
          addMapAmount(expensesNequiMap, exp.nequiAccount, amount);
        }
      }
    }

    const layawayRefundsOut = refundedLayawaysInPeriod.reduce(
      (sum, l) => sum + Number(l.refundedAmount),
      0,
    );

    // Aplicar transferencias internas (ej. Retiro Nequi -> Efectivo):
    // no alteran ventas ni total de caja, solo mueven saldo entre cuentas
    let totalTransferredToCash = 0;
    for (const tr of transfersInPeriod) {
      const amt = Number(tr.amount);
      if (
        tr.fromMethod === PaymentMethod.NEQUI &&
        tr.toMethod === PaymentMethod.EFECTIVO
      ) {
        cashByMethod.NEQUI -= amt;
        cashByMethod.EFECTIVO += amt;
        totalTransferredToCash += amt;
        addMapAmount(cashNequiMap, tr.fromNequiAccount, -amt);
      }
    }

    const totalSalesAmount = directSalesAmount + withdrawnLayawaysAmount;
    const netProfit = grossProfit - totalExpenses;
    const grossMarginPct =
      totalSalesAmount > 0
        ? Number(((grossProfit / totalSalesAmount) * 100).toFixed(2))
        : 0;

    // Flujo de Caja Real (SIN dinero de apartados)
    const totalCashIn = directSalesCashIn;
    const totalCashOut = totalExpenses;
    const netCashFlow = totalCashIn - totalCashOut;

    const heldAmount = activeLayaways.reduce(
      (sum, l) => sum + Number(l.paidAmount),
      0,
    );
    const pendingBalance = activeLayaways.reduce(
      (sum, l) => sum + Math.max(0, Number(l.totalAmount) - Number(l.paidAmount)),
      0,
    );
    const reservedItemsCount = activeLayaways.reduce(
      (sum, l) => sum + l.items.reduce((acc, i) => acc + i.quantity, 0),
      0,
    );

    const trend = Array.from(trendMap.values()).sort((a, b) =>
      a.label.localeCompare(b.label),
    );
    const topProducts = Array.from(topProductMap.values())
      .sort((a, b) => b.unitsSold - a.unitsSold)
      .slice(0, 10);

    const toSortedNequiList = (map: Map<string, number>) =>
      Array.from(map.entries())
        .map(([account, total]) => ({ account, total }))
        .sort((a, b) => b.total - a.total);

    return {
      range: { start: start.toISOString(), end: end.toISOString() },
      accrued: {
        salesCount: salesInPeriod.length,
        directSalesAmount,
        withdrawnLayawaysAmount,
        totalSalesAmount,
        totalCostOfGoodsSold,
        grossProfit,
        grossMarginPct,
        totalExpenses,
        netProfit,
      },
      cashFlow: {
        directSalesCashIn,
        totalCashIn,
        expensesCashOut: totalExpenses,
        totalCashOut,
        netCashFlow,
        byPaymentMethod: cashByMethod,
        expensesByPaymentMethod: expensesByMethod,
        byNequiAccount: toSortedNequiList(cashNequiMap),
        expensesByNequiAccount: toSortedNequiList(expensesNequiMap),
        totalTransferredToCash,
        transfers: transfersInPeriod.map((tr) => ({
          ...tr,
          amount: Number(tr.amount),
        })),
      },
      layawaysFlow: {
        paymentsIn: layawayPaymentsIn,
        refundsOut: layawayRefundsOut,
        netLayawayFlow: layawayPaymentsIn - layawayRefundsOut,
        byPaymentMethod: layawayByMethod,
        byNequiAccount: toSortedNequiList(layawayNequiMap),
      },
      layawaysControl: {
        activeCount: activeLayaways.length,
        heldAmount,
        pendingBalance,
        reservedItemsCount,
      },
      trend,
      topProducts,
    };
  }

  async getNequiBalances() {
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
      }),
      this.prisma.cashTransfer.findMany({
        where: { fromMethod: PaymentMethod.NEQUI },
      }),
    ]);

    const map = new Map<
      string,
      {
        account: string;
        totalReceived: number;
        totalExpenses: number;
        totalTransferredToCash: number;
      }
    >();

    const ensure = (raw: string | null | undefined) => {
      const account = raw?.trim() || 'Nequi sin especificar';
      if (!map.has(account)) {
        map.set(account, {
          account,
          totalReceived: 0,
          totalExpenses: 0,
          totalTransferredToCash: 0,
        });
      }
      return map.get(account)!;
    };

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
        if (line.paymentMethod === PaymentMethod.NEQUI) {
          ensure(line.nequiAccount).totalReceived += line.amount;
        }
      }
    }

    for (const exp of expenses) {
      ensure(exp.nequiAccount).totalExpenses += Number(exp.amount);
    }

    for (const tr of transfers) {
      ensure(tr.fromNequiAccount).totalTransferredToCash += Number(tr.amount);
    }

    return Array.from(map.values())
      .map((entry) => ({
        ...entry,
        pendingBalance:
          entry.totalReceived -
          entry.totalExpenses -
          entry.totalTransferredToCash,
      }))
      .sort((a, b) => b.pendingBalance - a.pendingBalance || a.account.localeCompare(b.account));
  }

  async getDashboard() {
    const todaySummary = await this.getSummary({ period: 'day' });
    const monthSummary = await this.getSummary({ period: 'month' });

    const [products, pendingInvoices, recentSales] = await Promise.all([
      this.prisma.product.findMany({
        where: { active: true },
        include: {
          brand: { select: { name: true } },
          category: { select: { name: true } },
          variants: { where: { active: true } },
        },
      }),
      this.prisma.purchaseInvoice.findMany({
        where: { status: 'PENDIENTE' },
        orderBy: { dueDate: 'asc' },
        take: 8,
        include: { brand: { select: { name: true } } },
      }),
      this.prisma.sale.findMany({
        where: { cancelled: false },
        orderBy: { saleDate: 'desc' },
        take: 5,
        include: {
          layaway: { select: { customerName: true } },
          items: {
            include: {
              productVariant: {
                include: { product: { select: { name: true } } },
              },
            },
          },
        },
      }),
    ]);

    let inventoryValueAtCost = 0;
    let inventoryValueAtSale = 0;
    let totalUnits = 0;
    const stockAlerts: Array<{
      productId: string;
      variantId: string;
      productName: string;
      brandName: string;
      size: string;
      stock: number;
      level: 'OUT' | 'CRITICAL' | 'LOW';
    }> = [];

    for (const prod of products) {
      for (const v of prod.variants) {
        const cost = Number(v.purchasePrice);
        const sale = Number(v.salePrice ?? prod.salePrice);
        inventoryValueAtCost += cost * v.stock;
        inventoryValueAtSale += sale * v.stock;
        totalUnits += v.stock;

        if (v.stock === 0) {
          stockAlerts.push({
            productId: prod.id,
            variantId: v.id,
            productName: prod.name,
            brandName: prod.brand.name,
            size: v.size,
            stock: v.stock,
            level: 'OUT',
          });
        } else if (v.stock <= 5) {
          stockAlerts.push({
            productId: prod.id,
            variantId: v.id,
            productName: prod.name,
            brandName: prod.brand.name,
            size: v.size,
            stock: v.stock,
            level: 'CRITICAL',
          });
        } else if (v.stock <= 10) {
          stockAlerts.push({
            productId: prod.id,
            variantId: v.id,
            productName: prod.name,
            brandName: prod.brand.name,
            size: v.size,
            stock: v.stock,
            level: 'LOW',
          });
        }
      }
    }

    stockAlerts.sort((a, b) => a.stock - b.stock);

    const todayCashSales = todaySummary.cashFlow.byPaymentMethod.EFECTIVO;
    const todayCashExpenses =
      todaySummary.cashFlow.expensesByPaymentMethod.EFECTIVO;

    return {
      today: {
        cashSales: todayCashSales,
        cashExpenses: todayCashExpenses,
        cashOnHand: todayCashSales - todayCashExpenses,
        accruedSales: todaySummary.accrued.totalSalesAmount,
        salesCount: todaySummary.accrued.salesCount,
        grossProfit: todaySummary.accrued.grossProfit,
        cashIn: todaySummary.cashFlow.totalCashIn,
        netCashFlow: todaySummary.cashFlow.netCashFlow,
      },
      month: {
        accruedSales: monthSummary.accrued.totalSalesAmount,
        grossProfit: monthSummary.accrued.grossProfit,
        expenses: monthSummary.accrued.totalExpenses,
        netProfit: monthSummary.accrued.netProfit,
        trend: monthSummary.trend,
        topProducts: monthSummary.topProducts.slice(0, 5),
      },
      layawaysControl: todaySummary.layawaysControl,
      inventory: {
        totalProducts: products.length,
        totalUnits,
        inventoryValueAtCost,
        inventoryValueAtSale,
        alertsCount: stockAlerts.length,
        alerts: stockAlerts.slice(0, 12),
      },
      pendingInvoices: pendingInvoices.map((inv) => ({
        ...inv,
        totalAmount: Number(inv.totalAmount),
      })),
      recentSales: recentSales.map((s) => ({
        id: s.id,
        saleDate: s.saleDate,
        totalAmount: Number(s.totalAmount),
        totalProfit: Number(s.totalProfit),
        paymentMethod: s.paymentMethod,
        nequiAccount: s.nequiAccount,
        fromLayawayCustomer: s.layaway?.customerName ?? null,
        itemsSummary: s.items
          .map(
            (i) =>
              `${i.productVariant.product.name} (${i.productVariant.size} x${i.quantity})`,
          )
          .join(', '),
      })),
    };
  }
}
