import { BadRequestException, Controller, Get, Query } from '@nestjs/common'
import { AdminRole } from '@prisma/client'
import { Roles } from '../common/decorators/roles.decorator'
import { AuditService } from './audit.service'

@Controller('admin/audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get('logs')
  async logs(
    @Query('action') action = '',
    @Query('resourceType') resourceType = '',
    @Query('adminId') adminId = '',
    @Query('take') take = '20',
    @Query('skip') skip = '0',
  ) {
    const parsedTake = Math.min(Math.max(Number(take) || 20, 1), 100)
    const parsedSkip = Math.max(Number(skip) || 0, 0)
    const query = { action, resourceType, adminId }
    const [rows, total] = await Promise.all([
      this.audit.list({ ...query, take: parsedTake, skip: parsedSkip }),
      this.audit.count(query),
    ])
    return { rows, total }
  }

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get('actions')
  actions() {
    // 前端筛选下拉的可选动作，集中维护避免散落硬编码。
    return [
      'PRODUCT_CREATE',
      'PRODUCT_UPDATE',
      'PRODUCT_DELETE',
      'PRODUCT_STATUS',
      'PRODUCT_IMAGE_UPLOAD',
      'PRODUCT_IMAGE_DELETE',
      'PRODUCT_IMAGE_REORDER',
      'CATEGORY_UPDATE',
      'INVENTORY_ADJUST',
      'ORDER_FULFILLMENT',
      'ORDER_NOTES',
      'CUSTOMER_UPDATE',
      'LOGIN',
      'LOGIN_FAILED',
      'LOGOUT',
    ]
  }
}
