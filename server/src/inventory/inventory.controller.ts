import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import { AdminRole, Prisma } from '@prisma/client'
import { z } from 'zod'
import { Roles } from '../common/decorators/roles.decorator'
import { PrismaService } from '../common/prisma.service'
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe'
import { CurrentAdmin, AdminPayload } from '../auth/decorators/current-admin.decorator'
import { AuditService } from '../audit/audit.service'

/** P6.2：低于或等于该数量的在售商品在后台显示库存不足预警。 */
export const LOW_STOCK_THRESHOLD = 5

const adjustInventorySchema = z.object({
  availableQuantity: z.number().int().min(0).max(2_147_483_647),
  // 空白理由不算理由：必须填写可追溯的业务原因。
  reason: z.string().trim().min(1).max(200),
})
type AdjustInventoryDto = z.infer<typeof adjustInventorySchema>

@Controller('admin/inventory')
export class InventoryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private ensureDb(): void {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Database is not configured or unavailable')
    }
  }

  /**
   * 库存与订单流水一致性检查（只读，不修改数据）。
   * 对每个商品核对：库存非负、每条流水前后数量连续、订单扣减与回补成对。
   * 历史测试订单（P6.2 前）缺少流水是已知事实，单独标注，不补造。
   */
  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get('consistency')
  async consistency() {
    this.ensureDb()
    const [inventories, movements] = await Promise.all([
      this.prisma.inventory.findMany({ select: { productId: true, availableQuantity: true } }),
      this.prisma.stockMovement.findMany({
        orderBy: { createdAt: 'asc' },
        select: { productId: true, previousQuantity: true, delta: true, newQuantity: true, type: true },
      }),
    ])

    const negativeStock = inventories.filter((item) => item.availableQuantity < 0).map((item) => item.productId)
    const badContinuity = movements.filter(
      (movement) => movement.previousQuantity + movement.delta !== movement.newQuantity,
    ).length
    const badDeltaType = movements.filter(
      (movement) =>
        (movement.type === 'ORDER_DEDUCT' && movement.delta >= 0) ||
        (movement.type === 'ORDER_RESTORE' && movement.delta <= 0),
    ).length

    const liveOrdersMissingDeduct = await this.prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
      SELECT COUNT(*)::int AS count
      FROM "Order" o
      WHERE o."environment" = 'LIVE'
        AND o."fulfillmentStatus" <> 'CANCELLED'
        AND NOT EXISTS (
          SELECT 1 FROM "StockMovement" sm
          WHERE sm."orderId" = o."id" AND sm."type" = 'ORDER_DEDUCT'
        )
    `)

    return {
      checkedAt: new Date().toISOString(),
      inventoryRows: inventories.length,
      movementRows: movements.length,
      negativeStockProducts: negativeStock,
      brokenContinuityRows: badContinuity,
      wrongSignedDeltaRows: badDeltaType,
      liveOrdersWithoutDeductMovement: Number(liveOrdersMissingDeduct[0]?.count ?? 0),
      passed:
        negativeStock.length === 0 &&
        badContinuity === 0 &&
        badDeltaType === 0 &&
        Number(liveOrdersMissingDeduct[0]?.count ?? 0) === 0,
    }
  }

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get()
  async list(
    @Query('search') search = '',
    @Query('lowStock') lowStock = '',
    @Query('take') take = '20',
    @Query('skip') skip = '0',
  ) {
    this.ensureDb()
    const where: Prisma.InventoryWhereInput = {
      ...(lowStock === '1' ? { availableQuantity: { lte: LOW_STOCK_THRESHOLD } } : {}),
      ...(search
        ? {
            product: {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { slug: { contains: search, mode: 'insensitive' } },
                { sku: { contains: search, mode: 'insensitive' } },
                { supplierCode: { contains: search, mode: 'insensitive' } },
              ],
            },
          }
        : {}),
    }
    return this.prisma.inventory.findMany({
      where,
      orderBy: { availableQuantity: 'asc' },
      take: Math.min(Math.max(Number(take) || 20, 1), 100),
      skip: Math.max(Number(skip) || 0, 0),
      include: {
        product: {
          select: { name: true, slug: true, sku: true, supplierCode: true, status: true },
        },
      },
    })
  }

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get('adjustments')
  async adjustments(
    @Query('productId') productId = '',
    @Query('take') take = '20',
    @Query('skip') skip = '0',
  ) {
    this.ensureDb()
    return this.prisma.inventoryAdjustment.findMany({
      where: productId ? { productId } : undefined,
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(Number(take) || 20, 1), 100),
      skip: Math.max(Number(skip) || 0, 0),
      include: {
        product: { select: { name: true, slug: true } },
        operator: { select: { email: true, role: true } },
      },
    })
  }

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get('movements')
  async movements(
    @Query('productId') productId = '',
    @Query('orderId') orderId = '',
    @Query('take') take = '20',
    @Query('skip') skip = '0',
  ) {
    this.ensureDb()
    return this.prisma.stockMovement.findMany({
      where: {
        ...(productId ? { productId } : {}),
        ...(orderId ? { orderId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(Number(take) || 20, 1), 100),
      skip: Math.max(Number(skip) || 0, 0),
      include: {
        product: { select: { name: true, slug: true } },
        order: { select: { orderNumber: true, environment: true } },
        operator: { select: { email: true, role: true } },
      },
    })
  }

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Patch(':productId')
  async adjust(
    @Param('productId') productId: string,
    @Body(new ZodValidationPipe(adjustInventorySchema)) dto: AdjustInventoryDto,
    @CurrentAdmin() admin: AdminPayload,
  ) {
    this.ensureDb()
    if (!admin?.sub) throw new UnauthorizedException('Missing admin session')

    return this.prisma.$transaction(async (tx) => {
      const inventory = await tx.inventory.findUnique({ where: { productId } })
      if (!inventory) throw new NotFoundException('Inventory not found')

      const product = await tx.product.findUnique({
        where: { id: productId },
        select: { sku: true, supplierCode: true },
      })
      const previousQuantity = inventory.availableQuantity
      const delta = dto.availableQuantity - previousQuantity

      const updated = await tx.inventory.update({
        where: { productId },
        data: { availableQuantity: dto.availableQuantity },
      })

      // 保留原有 InventoryAdjustment 历史；P6.2 起所有人工维护同时写入统一流水。
      const adjustment = delta
        ? await tx.inventoryAdjustment.create({
            data: {
              inventoryId: inventory.id,
              productId,
              delta,
              previousQuantity,
              newQuantity: dto.availableQuantity,
              reason: dto.reason,
              operatorAdminId: admin.sub,
            },
          })
        : null

      await tx.stockMovement.create({
        data: {
          productId,
          skuSnapshot: product?.sku ?? product?.supplierCode ?? null,
          previousQuantity,
          delta,
          newQuantity: dto.availableQuantity,
          type: 'MANUAL_ADJUSTMENT',
          reason: dto.reason,
          operatorAdminId: admin.sub,
        },
      })

      await this.audit
        .record({
          adminId: admin.sub,
          adminEmail: admin.email,
          action: 'INVENTORY_ADJUST',
          resourceType: 'Inventory',
          resourceId: productId,
          summary: `Stock ${previousQuantity} -> ${dto.availableQuantity} (${dto.reason})`,
          metadata: { delta, reason: dto.reason },
        })
        .catch(() => undefined)

      return { inventory: updated, adjustment }
    })
  }
}
