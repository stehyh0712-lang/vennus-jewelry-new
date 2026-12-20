import { Module } from '@nestjs/common'
import { CategoriesController } from './categories.controller'
import { AdminCategoriesController } from './admin-categories.controller'
import { AuditModule } from '../audit/audit.module'

@Module({
  imports: [AuditModule],
  controllers: [CategoriesController, AdminCategoriesController],
})
export class CategoriesModule {}
