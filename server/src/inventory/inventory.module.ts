import { Module } from '@nestjs/common'
import { InventoryController } from './inventory.controller'
import { AuditModule } from '../audit/audit.module'

@Module({
  imports: [AuditModule],
  controllers: [InventoryController],
})
export class InventoryModule {}
