import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Patch,
  Query,
  Res,
} from '@nestjs/common'
import type { Response } from 'express'
import { AdminRole } from '@prisma/client'
import { z } from 'zod'
import { parseOrderEnvironment } from '../common/order-environment'
import { CurrentAdmin, type AdminPayload } from '../auth/decorators/current-admin.decorator'
import { Roles } from '../common/decorators/roles.decorator'
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe'
import { AuditService } from '../audit/audit.service'
import { CustomersService } from './customers.service'

const updateCustomerSchema = z
  .object({
    firstName: z.string().trim().max(80).nullable().optional(),
    lastName: z.string().trim().max(80).nullable().optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'No fields to update' })
type UpdateCustomerDto = z.infer<typeof updateCustomerSchema>

@Controller('admin/customers')
export class CustomersController {
  constructor(
    private readonly customers: CustomersService,
    private readonly audit: AuditService,
  ) {}

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get()
  list(
    @Query('search') search = '',
    @Query('environment') environment = '',
    @Query('take') take = '20',
    @Query('skip') skip = '0',
  ) {
    return this.customers.findAllAdmin(
      search,
      Math.min(Math.max(Number(take) || 20, 1), 100),
      Math.max(Number(skip) || 0, 0),
      parseOrderEnvironment(environment),
    )
  }

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(
    @Res({ passthrough: true }) res: Response,
    @Query('search') search = '',
    @Query('environment') environment = '',
  ) {
    const csv = await this.customers.exportCsv(search, parseOrderEnvironment(environment))
    res.setHeader('Content-Disposition', 'attachment; filename="vennus-customers.csv"')
    return `\uFEFF${csv}`
  }

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get(':id')
  detail(@Param('id') id: string, @Query('environment') environment = '') {
    return this.customers.findOneAdmin(id, parseOrderEnvironment(environment))
  }

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCustomerSchema)) dto: UpdateCustomerDto,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    const result = await this.customers.updateAdmin(id, dto)
    await this.audit
      .record({
        adminId: admin?.sub,
        adminEmail: admin?.email,
        action: 'CUSTOMER_UPDATE',
        resourceType: 'Customer',
        resourceId: id,
        summary: `Customer ${result.email} profile updated`,
        metadata: { fields: Object.keys(dto) },
      })
      .catch(() => undefined)
    return result
  }
}
