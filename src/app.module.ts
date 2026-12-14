import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { BrandsModule } from './catalog/brands/brands.module';
import { CategoriesModule } from './catalog/categories/categories.module';
import { ProductsModule } from './catalog/products/products.module';
import { ExpensesModule } from './finance/expenses/expenses.module';
import { ReportsModule } from './finance/reports/reports.module';
import { CashTransfersModule } from './finance/transfers/cash-transfers.module';
import { LayawaysModule } from './layaways/layaways.module';
import { PrismaModule } from './prisma/prisma.module';
import { InvoicesModule } from './purchases/invoices/invoices.module';
import { SalesModule } from './sales/sales.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuthModule,
    BrandsModule,
    CategoriesModule,
    ProductsModule,
    InvoicesModule,
    SalesModule,
    LayawaysModule,
    ExpensesModule,
    CashTransfersModule,
    ReportsModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
  ],
})
export class AppModule {}
