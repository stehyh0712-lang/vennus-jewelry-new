import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  Patch,
  Post,
  HttpException,
  HttpStatus,
  Query,
  Req,
  Res,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { FulfillmentStatus, PaymentStatus } from '@prisma/client'
import { z } from 'zod'
import { Public } from '../auth/decorators/public.decorator'
import { CurrentAdmin, type AdminPayload } from '../auth/decorators/current-admin.decorator'
import { parseOrderEnvironment } from '../common/order-environment'
import { Roles } from '../common/decorators/roles.decorator'
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe'
import { AuditService } from '../audit/audit.service'
import { OrdersService } from './orders.service'
import { CreateOrderDto, createOrderSchema } from './dto/create-order.dto'
import { lookupOrderSchema, type LookupOrderDto } from '../payments/payment.dto'

/** 订单查询的轻量 IP 限流：只读接口也需要防止订单号枚举。 */
const lookupAttempts = new Map<string, { count: number; resetAt: number }>()
function assertLookupAllowed(ip: string) {
  const now = Date.now()
  const entry = lookupAttempts.get(ip)
  if (!entry || entry.resetAt <= now) {
    lookupAttempts.set(ip, { count: 1, resetAt: now + 15 * 60_000 })
    return
  }
  if (entry.count >= 30) {
    throw new HttpException('Too many order lookup attempts', HttpStatus.TOO_MANY_REQUESTS)
  }
  entry.count += 1
}

const updateFulfillmentSchema = z.object({
  fulfillmentStatus: z.enum([
    'UNFULFILLED',
    'PACKED',
    'SHIPPED',
    'DELIVERED',
    'CANCELLED',
  ]),
})
type UpdateFulfillmentDto = z.infer<typeof updateFulfillmentSchema>

const updateNotesSchema = z.object({
  notes: z.string().max(2000).nullable(),
})
type UpdateNotesDto = z.infer<typeof updateNotesSchema>

/** 解析后台公共筛选参数（列表、计数、导出共用）。 */
function parseAdminQuery(query: {
  search?: string
  paymentStatus?: string
  fulfillmentStatus?: string
  environment?: string
  dateFrom?: string
  dateTo?: string
  minAmount?: string
  maxAmount?: string
}) {
  const parsedPayment = query.paymentStatus
    ? Object.values(PaymentStatus).find((value) => value === query.paymentStatus)
    : undefined
  const parsedFulfillment = query.fulfillmentStatus
    ? Object.values(FulfillmentStatus).find((value) => value === query.fulfillmentStatus)
    : undefined
  if (query.paymentStatus && !parsedPayment) throw new BadRequestException('Invalid payment status')
  if (query.fulfillmentStatus && !parsedFulfillment) {
    throw new BadRequestException('Invalid fulfillment status')
  }

  const parseDate = (value?: string, endOfDay = false) => {
    if (!value) return undefined
    const date = new Date(endOfDay ? `${value}T23:59:59.999Z` : `${value}T00:00:00.000Z`)
    if (Number.isNaN(date.getTime())) throw new BadRequestException('Invalid date filter')
    return date
  }
  const parseAmount = (value?: string) => {
    if (value === undefined || value === '') return undefined
    const amount = Number(value)
    if (!Number.isFinite(amount) || amount < 0) throw new BadRequestException('Invalid amount filter')
    return Math.round(amount * 100) // 前端按「元」传入，内部为分
  }

  return {
    search: query.search || undefined,
    paymentStatus: parsedPayment,
    fulfillmentStatus: parsedFulfillment,
    environment: parseOrderEnvironment(query.environment || ''),
    dateFrom: parseDate(query.dateFrom),
    dateTo: parseDate(query.dateTo, true),
    minAmount: parseAmount(query.minAmount),
    maxAmount: parseAmount(query.maxAmount),
  }
}

@Controller()
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Post('orders')
  async create(@Body(new ZodValidationPipe(createOrderSchema)) dto: CreateOrderDto) {
    return this.orders.create(dto)
  }

  @Public()
  @Get('orders/confirmation/:token')
  confirmation(@Param('token') token: string) {
    return this.orders.findForConfirmation(token)
  }

  /** P7 订单查询：订单号 + 邮箱双要素，避免普通用户凭订单号枚举他人订单。 */
  @Public()
  @Post('orders/lookup')
  lookup(
    @Body(new ZodValidationPipe(lookupOrderSchema)) dto: LookupOrderDto,
    @Req() req: Request,
  ) {
    assertLookupAllowed(req.ip || 'unknown')
    return this.orders.findForLookup(dto.orderNumber, dto.email)
  }

  @Roles('ADMIN', 'STAFF')
  @Get('admin/orders')
  async adminList(
    @Query('search') search = '',
    @Query('paymentStatus') paymentStatus = '',
    @Query('fulfillmentStatus') fulfillmentStatus = '',
    @Query('environment') environment = '',
    @Query('dateFrom') dateFrom = '',
    @Query('dateTo') dateTo = '',
    @Query('minAmount') minAmount = '',
    @Query('maxAmount') maxAmount = '',
    @Query('take') take = '20',
    @Query('skip') skip = '0',
  ) {
    const query = parseAdminQuery({
      search, paymentStatus, fulfillmentStatus, environment, dateFrom, dateTo, minAmount, maxAmount,
    })
    return this.orders.findAllAdmin({
      ...query,
      take: Math.min(Math.max(Number(take) || 20, 1), 100),
      skip: Math.max(Number(skip) || 0, 0),
    })
  }

  @Roles('ADMIN', 'STAFF')
  @Get('admin/orders/count')
  async adminCount(
    @Query('search') search = '',
    @Query('paymentStatus') paymentStatus = '',
    @Query('fulfillmentStatus') fulfillmentStatus = '',
    @Query('environment') environment = '',
    @Query('dateFrom') dateFrom = '',
    @Query('dateTo') dateTo = '',
    @Query('minAmount') minAmount = '',
    @Query('maxAmount') maxAmount = '',
  ) {
    const query = parseAdminQuery({
      search, paymentStatus, fulfillmentStatus, environment, dateFrom, dateTo, minAmount, maxAmount,
    })
    return { total: await this.orders.countAdmin(query) }
  }

  @Roles('ADMIN', 'STAFF')
  @Get('admin/orders/export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(
    @Res({ passthrough: true }) res: Response,
    @Query('search') search = '',
    @Query('paymentStatus') paymentStatus = '',
    @Query('fulfillmentStatus') fulfillmentStatus = '',
    @Query('environment') environment = '',
    @Query('dateFrom') dateFrom = '',
    @Query('dateTo') dateTo = '',
    @Query('minAmount') minAmount = '',
    @Query('maxAmount') maxAmount = '',
  ) {
    const query = parseAdminQuery({
      search, paymentStatus, fulfillmentStatus, environment, dateFrom, dateTo, minAmount, maxAmount,
    })
    const csv = await this.orders.exportCsv(query)
    res.setHeader('Content-Disposition', 'attachment; filename="vennus-orders.csv"')
    return `\uFEFF${csv}`
  }

  @Roles('ADMIN', 'STAFF')
  @Get('admin/orders/:id')
  adminDetail(@Param('id') id: string, @Query('environment') environment = '') {
    return this.orders.findOneAdmin(id, parseOrderEnvironment(environment))
  }

  @Roles('ADMIN', 'STAFF')
  @Patch('admin/orders/:id/fulfillment')
  async updateFulfillment(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateFulfillmentSchema)) dto: UpdateFulfillmentDto,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    const result = await this.orders.updateFulfillmentStatus(id, dto.fulfillmentStatus, {
      id: admin?.sub,
      email: admin?.email,
    })
    await this.audit
      .record({
        adminId: admin?.sub,
        adminEmail: admin?.email,
        action: 'ORDER_FULFILLMENT',
        resourceType: 'Order',
        resourceId: id,
        summary: `Order ${result.orderNumber} fulfillment -> ${dto.fulfillmentStatus}`,
        metadata: { toStatus: dto.fulfillmentStatus },
      })
      .catch(() => undefined)
    return result
  }

  @Roles('ADMIN', 'STAFF')
  @Patch('admin/orders/:id/notes')
  async updateNotes(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateNotesSchema)) dto: UpdateNotesDto,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    const result = await this.orders.updateNotes(id, dto.notes)
    await this.audit
      .record({
        adminId: admin?.sub,
        adminEmail: admin?.email,
        action: 'ORDER_NOTES',
        resourceType: 'Order',
        resourceId: id,
        summary: `Order ${result.orderNumber} notes updated`,
      })
      .catch(() => undefined)
    return result
  }
}
