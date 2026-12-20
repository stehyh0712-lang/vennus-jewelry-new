import { Module } from '@nestjs/common'
import { AuditModule } from '../audit/audit.module'
import { CommonModule } from '../common/common.module'
import { StripeController } from './stripe.controller'
import { StripeProvider } from './stripe.provider'
import { StripeService } from './stripe.service'

@Module({
  imports: [CommonModule, AuditModule],
  controllers: [StripeController],
  providers: [StripeProvider, StripeService],
  exports: [StripeService, StripeProvider],
})
export class StripeModule {}
