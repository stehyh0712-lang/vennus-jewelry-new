import { Module } from '@nestjs/common'
import { AppConfigModule } from './config/config.module'
import { CommonModule } from './common/common.module'
import { AuthModule } from './auth/auth.module'
import { HealthModule } from './health/health.module'
import { ProductsModule } from './products/products.module'
import { CategoriesModule } from './categories/categories.module'
import { CustomersModule } from './customers/customers.module'
import { OrdersModule } from './orders/orders.module'
import { InventoryModule } from './inventory/inventory.module'
import { PaymentsModule } from './payments/payments.module'
import { UploadsModule } from './uploads/uploads.module'
import { AuditModule } from './audit/audit.module'
import { StatsModule } from './stats/stats.module'
import { StripeModule } from './stripe/stripe.module'

@Module({
  imports: [
    AppConfigModule,
    CommonModule,
    AuthModule,
    HealthModule,
    ProductsModule,
    CategoriesModule,
    CustomersModule,
    OrdersModule,
    InventoryModule,
    PaymentsModule,
    UploadsModule,
    AuditModule,
    StatsModule,
    StripeModule,
  ],
})
export class AppModule {}
