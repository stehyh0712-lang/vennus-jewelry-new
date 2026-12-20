import { Module } from '@nestjs/common'
import { ProductsController } from './products.controller'
import { AdminProductsController } from './admin-products.controller'
import { ProductsService } from './products.service'
import { AuditModule } from '../audit/audit.module'

@Module({
  imports: [AuditModule],
  controllers: [ProductsController, AdminProductsController],
  providers: [ProductsService],
  exports: [ProductsService],
})
export class ProductsModule {}
