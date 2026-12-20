import { Module } from '@nestjs/common'
import { AuditModule } from '../audit/audit.module'
import { OrdersModule } from '../orders/orders.module'
import { PaymentsController } from './payments.controller'
import { PaymentsService } from './payments.service'
import { PayPalProvider } from './paypal.provider'

@Module({
  imports: [AuditModule, OrdersModule],
  controllers: [PaymentsController],
  providers: [PaymentsService, PayPalProvider],
  exports: [PaymentsService],
})
export class PaymentsModule {}
