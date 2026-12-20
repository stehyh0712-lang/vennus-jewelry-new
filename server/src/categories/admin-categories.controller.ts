import { Body, Controller, Get, NotFoundException, Param, Patch } from '@nestjs/common'
import { AdminRole } from '@prisma/client'
import { z } from 'zod'
import { Roles } from '../common/decorators/roles.decorator'
import { PrismaService } from '../common/prisma.service'
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe'
import { CurrentAdmin, type AdminPayload } from '../auth/decorators/current-admin.decorator'
import { AuditService } from '../audit/audit.service'

const updateCategorySchema = z
  .object({
    name: z.string().min(1).max(120).optional(),
    description: z.string().optional(),
    sortOrder: z.number().int().min(0).max(999).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'No fields to update' })
type UpdateCategoryDto = z.infer<typeof updateCategorySchema>

@Controller('admin/categories')
export class AdminCategoriesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get()
  list() {
    return this.prisma.category.findMany({
      orderBy: { sortOrder: 'asc' },
      include: { _count: { select: { products: true } } },
    })
  }

  @Roles(AdminRole.ADMIN)
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCategorySchema)) dto: UpdateCategoryDto,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    const category = await this.prisma.category.findUnique({ where: { id } })
    if (!category) throw new NotFoundException('Category not found')
    const updated = await this.prisma.category.update({ where: { id }, data: dto })
    await this.audit
      .record({
        adminId: admin?.sub,
        adminEmail: admin?.email,
        action: 'CATEGORY_UPDATE',
        resourceType: 'Category',
        resourceId: id,
        summary: `Category updated: ${updated.name}`,
        metadata: { fields: Object.keys(dto) },
      })
      .catch(() => undefined)
    return updated
  }
}
