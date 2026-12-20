import { Controller, Get } from '@nestjs/common'
import { AdminRole } from '@prisma/client'
import { Roles } from '../common/decorators/roles.decorator'
import { StatsService } from './stats.service'

@Controller('admin/stats')
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get('overview')
  overview() {
    return this.stats.overview()
  }
}
