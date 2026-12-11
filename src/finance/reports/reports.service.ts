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
    ] = await Promise.all([
      this.prisma.sale.findMany({
        where: {
          cancelled: false,
          saleDate: { gte: start, lte: end },
        },
        include: {
          items: {
            include: {
              productVariant: {
                include: {
                  product: {
                    select: { id: true, name: true, code: true, brand: { select: { name: true } } },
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
    ]);

    // 1. Ventas Devengadas y Ganancias (Sale: directas + apartados retirados en el período)
    let directSalesAmount = 0;
    let withdrawnLayawaysAmount = 0;
    let totalCostOfGoodsSold = 0;
    let grossProfit = 0;

    // 2. Flujo de Caja Real (solo ventas directas + abonos reales recibidos en el período)
    let directSalesCashIn = 0;
    const cashByMethod: Record<'EFECTIVO' | 'TARJETA' | 'NEQUI', number> = {
      EFECTIVO: 0,
      TARJETA: 0,
      NEQUI: 0,
    };
    const nequiMap = new Map<
      string,
      { account: string; directSales: number; layawayPayments: number; total: number }
    >();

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
      { label: string; accruedSales: number; grossProfit: number; cashIn: number; expenses: number }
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

    const addNequiEntry = (
      accountRaw: string | null | undefined,
      amount: number,
      source: 'direct' | 'layaway',
    ) => {
      const account = accountRaw?.trim() || 'Nequi sin especificar';
      const entry = nequiMap.get(account) ?? {
        account,
        directSales: 0,
        layawayPayments: 0,
        total: 0,
      };
      if (source === 'direct') entry.directSales += amount;
      else entry.layawayPayments += amount;
      entry.total += amount;
      nequiMap.set(account, entry);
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
        directSalesCashIn += amount;
        trend.cashIn += amount;

        if (
          sale.paymentMethod === PaymentMethod.EFECTIVO ||
          sale.paymentMethod === PaymentMethod.TARJETA ||
          sale.paymentMethod === PaymentMethod.NEQUI
        ) {
          cashByMethod[sale.paymentMethod] += amount;
          if (sale.paymentMethod === PaymentMethod.NEQUI) {
            addNequiEntry(sale.nequiAccount, amount, 'direct');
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

    let layawayPaymentsCashIn = 0;
    for (const lp of layawayPaymentsInPeriod) {
      const amount = Number(lp.amount);
      layawayPaymentsCashIn += amount;
      const trend = ensureTrend(getBucketKey(lp.paidAt));
      trend.cashIn += amount;

      if (
        lp.paymentMethod === PaymentMethod.EFECTIVO ||
        lp.paymentMethod === PaymentMethod.TARJETA ||
        lp.paymentMethod === PaymentMethod.NEQUI
      ) {
        cashByMethod[lp.paymentMethod] += amount;
        if (lp.paymentMethod === PaymentMethod.NEQUI) {
          addNequiEntry(lp.nequiAccount, amount, 'layaway');
        }
      }
    }

    let totalExpenses = 0;
    for (const exp of expensesInPeriod) {
      const amount = Number(exp.amount);
      totalExpenses += amount;
      const trend = ensureTrend(getBucketKey(exp.date));
      trend.expenses += amount;
    }

    const layawayRefundsCashOut = refundedLayawaysInPeriod.reduce(
      (sum, l) => sum + Number(l.refundedAmount),
      0,
    );

    const totalSalesAmount = directSalesAmount + withdrawnLayawaysAmount;
    const netProfit = grossProfit - totalExpenses;
    const grossMarginPct =
      totalSalesAmount > 0
        ? Number(((grossProfit / totalSalesAmount) * 100).toFixed(2))
        : 0;

    const totalCashIn = directSalesCashIn + layawayPaymentsCashIn;
    const totalCashOut = totalExpenses + layawayRefundsCashOut;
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
        layawayPaymentsCashIn,
        totalCashIn,
        expensesCashOut: totalExpenses,
        layawayRefundsCashOut,
        totalCashOut,
        netCashFlow,
        byPaymentMethod: cashByMethod,
        byNequiAccount: Array.from(nequiMap.values()).sort(
          (a, b) => b.total - a.total,
        ),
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

    return {
      today: {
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
          .map((i) => `${i.productVariant.product.name} (${i.productVariant.size} x${i.quantity})`)
          .join(', '),
      })),
    };
  }
}
