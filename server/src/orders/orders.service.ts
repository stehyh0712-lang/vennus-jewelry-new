import { randomUUID } from 'node:crypto'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import {
  InvoiceStatus,
  PaymentVerificationStatus,
  Prisma,
  RefundStatus,
  type FulfillmentStatus,
  type OrderEnvironment,
  type PaymentStatus,
} from '@prisma/client'
import { PrismaService } from '../common/prisma.service'
import {
  publicInvoiceUrl,
  toPaymentDisplayStatus,
} from '../payments/payment-status'
import {
  publicCheckoutUrl,
  toCheckoutDisplayStatus,
} from '../stripe/stripe-status'
import type { OrderEnvironmentFilter } from '../common/order-environment'
import { CreateOrderDto } from './dto/create-order.dto'
import { assertTransition } from './order-status-machine'

const MAX_INT = 2_147_483_647

// P6：本阶段不接入支付或物流计费；运费由服务端明确固定为 0，不接受前端报价。
const SERVICE_SHIPPING_FEE_CENTS = 0

/**
 * 后台订单统一展示状态（6 态）。
 * 不由管理员直接写入，而是根据支付状态 + 履约状态派生。
 * - 待付款 AWAITING_PAYMENT：支付未完成
 * - 已付款 PAID：支付完成，尚未打包
 * - 处理中 PROCESSING：已付款并打包
 * - 已发货 SHIPPED
 * - 已完成 COMPLETED：已送达
 * - 已取消 CANCELLED
 * 支付状态只能由真实支付回调写入 PAID，后台接口不提供修改支付状态的入口。
 */
export type DisplayOrderStatus =
  | 'AWAITING_PAYMENT'
  | 'PAID'
  | 'PROCESSING'
  | 'SHIPPED'
  | 'COMPLETED'
  | 'CANCELLED'

export function toDisplayStatus(order: {
  paymentStatus: PaymentStatus
  fulfillmentStatus: FulfillmentStatus
}): DisplayOrderStatus {
  if (order.fulfillmentStatus === 'CANCELLED' || order.paymentStatus === 'REFUNDED') {
    return 'CANCELLED'
  }
  if (order.paymentStatus !== 'PAID') return 'AWAITING_PAYMENT'
  switch (order.fulfillmentStatus) {
    case 'DELIVERED':
      return 'COMPLETED'
    case 'SHIPPED':
      return 'SHIPPED'
    case 'PACKED':
      return 'PROCESSING'
    default:
      return 'PAID'
  }
}

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService) {}

  private ensureDb(): void {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Database is not configured or unavailable')
    }
  }

  /** P7：把订单 + 最近支付记录派生为统一的消费者状态。 */
  private paymentDisplayForOrder(order: {
    paymentStatus: PaymentStatus
    fulfillmentStatus: FulfillmentStatus
    payments: Array<{
      provider: string
      invoiceStatus: InvoiceStatus
      verificationStatus: PaymentVerificationStatus
      refundStatus: RefundStatus
    }>
  }) {
    const latest = order.payments[0]
    // P8：Stripe 订单使用 Checkout 状态机，P7 人工 Invoice 订单保持原口径。
    if (latest?.provider === 'STRIPE_CHECKOUT') {
      return toCheckoutDisplayStatus({
        paymentStatus: order.paymentStatus,
        fulfillmentStatus: order.fulfillmentStatus,
        invoiceStatus: latest.invoiceStatus,
        verificationStatus: latest.verificationStatus,
        refundStatus: latest.refundStatus,
      })
    }
    return toPaymentDisplayStatus({
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      invoiceStatus: latest?.invoiceStatus ?? InvoiceStatus.NONE,
      verificationStatus: latest?.verificationStatus ?? PaymentVerificationStatus.UNVERIFIED,
      refundStatus: latest?.refundStatus ?? RefundStatus.NONE,
    })
  }

  /** P7：待付款期限只影响人工释放库存，不自动改写订单状态。 */
  private unpaidOrderTtlHours(): number {
    const parsed = Number(process.env.UNPAID_ORDER_TTL_HOURS ?? 48)
    return Number.isFinite(parsed) && parsed >= 1 && parsed <= 720 ? parsed : 48
  }

  /**
   * 下单：价格、库存、客户写入、订单落库与库存流水全部在同一数据库事务内完成。
   * - 价格只从 ProductPrice 读取，客户端金额字段在 DTO 层被剥离。
   * - 库存通过条件更新（availableQuantity >= quantity）原子扣减，防止超卖。
   * - 支付状态固定 PENDING，环境固定 LIVE；不模拟支付成功，也不接入 PayPal。
   */
  async create(dto: CreateOrderDto) {
    this.ensureDb()

    const quantities = new Map<string, number>()
    for (const item of dto.items) {
      quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity)
    }
    const productIds = [...quantities.keys()]

    return this.prisma.$transaction(async (tx) => {
      const products = await tx.product.findMany({
        where: { id: { in: productIds }, status: 'ACTIVE' },
        include: { prices: true },
      })

      if (products.length !== productIds.length) {
        throw new BadRequestException('One or more products are unavailable')
      }

      const productById = new Map(products.map((product) => [product.id, product]))
      const lineItems: Array<{
        productId: string
        productNameSnapshot: string
        skuSnapshot: string | null
        unitPrice: number
        quantity: number
        lineTotal: number
      }> = []

      let subtotal = 0

      for (const [productId, quantity] of quantities) {
        const product = productById.get(productId)!
        const price = product.prices.find((p) => p.currency === dto.currency)

        if (!price) {
          throw new BadRequestException(`Product ${product.slug} has no price in ${dto.currency}`)
        }
        if (!Number.isSafeInteger(price.amount) || price.amount <= 0) {
          throw new BadRequestException(`Product ${product.slug} has an invalid price`)
        }

        const lineTotal = price.amount * quantity
        if (!Number.isSafeInteger(lineTotal) || lineTotal > MAX_INT) {
          throw new BadRequestException(`Line total overflow for product ${product.slug}`)
        }

        subtotal += lineTotal
        lineItems.push({
          productId,
          productNameSnapshot: product.name,
          skuSnapshot: product.sku ?? product.supplierCode ?? null,
          unitPrice: price.amount,
          quantity,
          lineTotal,
        })
      }

      if (!Number.isSafeInteger(subtotal) || subtotal > MAX_INT) {
        throw new BadRequestException('Order subtotal overflow')
      }

      const totalAmount = subtotal + SERVICE_SHIPPING_FEE_CENTS
      if (!Number.isSafeInteger(totalAmount) || totalAmount > MAX_INT) {
        throw new BadRequestException('Order total overflow')
      }

      const nameParts = (dto.fullName || '').trim().split(/\s+/).filter(Boolean)
      const firstName =
        dto.firstName || (nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : nameParts[0]) || null
      const lastName =
        dto.lastName || (nameParts.length > 1 ? nameParts[nameParts.length - 1] : null) || null

      const inventories = await tx.inventory.findMany({
        where: { productId: { in: productIds } },
        select: { productId: true },
      })
      if (inventories.length !== productIds.length) {
        throw new ConflictException('Inventory is not configured for one or more products')
      }

      const deductions: Array<{
        productId: string
        skuSnapshot: string | null
        quantity: number
        previousQuantity: number
        newQuantity: number
      }> = []

      for (const [productId, quantity] of quantities) {
        // 条件更新持有该库存行锁直到事务结束，并发下只有一个请求能扣到最后一件。
        const updated = await tx.inventory.updateMany({
          where: {
            productId,
            availableQuantity: { gte: quantity },
          },
          data: { availableQuantity: { decrement: quantity } },
        })

        if (updated.count !== 1) {
          throw new ConflictException(`Insufficient inventory for product ${productId}`)
        }

        const after = await tx.inventory.findUniqueOrThrow({
          where: { productId },
          select: { availableQuantity: true },
        })
        deductions.push({
          productId,
          skuSnapshot: productById.get(productId)!.sku ?? productById.get(productId)!.supplierCode ?? null,
          quantity,
          previousQuantity: after.availableQuantity + quantity,
          newQuantity: after.availableQuantity,
        })
      }

      const customer = await tx.customer.upsert({
        where: { email: dto.email },
        update: {
          firstName,
          lastName,
          phone: dto.phone,
        },
        create: {
          email: dto.email,
          firstName,
          lastName,
          phone: dto.phone,
        },
      })

      const orderNumber = `VN-${Date.now().toString(36).toUpperCase()}-${randomUUID()
        .slice(0, 8)
        .toUpperCase()}`

      const order = await tx.order.create({
        data: {
          orderNumber,
          environment: 'LIVE' satisfies OrderEnvironment,
          confirmationToken: randomUUID(),
          customerId: customer.id,
          currency: dto.currency,
          subtotal,
          shippingFee: SERVICE_SHIPPING_FEE_CENTS,
          totalAmount,
          paymentStatus: 'PENDING',
          fulfillmentStatus: 'UNFULFILLED',
          paymentDueAt: new Date(Date.now() + this.unpaidOrderTtlHours() * 3_600_000),
          shippingEmail: dto.email,
          shippingPhone: dto.phone,
          shippingFirstName: firstName,
          shippingLastName: lastName,
          shippingAddressLine1: dto.shippingAddress?.addressLine1,
          shippingAddressLine2: dto.shippingAddress?.addressLine2,
          shippingCity: dto.shippingAddress?.city,
          shippingProvince: dto.shippingAddress?.province,
          shippingPostalCode: dto.shippingAddress?.postalCode,
          shippingCountryCode: dto.shippingAddress?.countryCode,
          items: { create: lineItems },
        },
        include: { items: true },
      })

      // P6.2：每笔订单扣减都有独立流水，包含 SKU、订单号、前后数量、类型与时间。
      await tx.stockMovement.createMany({
        data: deductions.map((entry) => ({
          productId: entry.productId,
          skuSnapshot: entry.skuSnapshot,
          orderId: order.id,
          orderNumber: order.orderNumber,
          previousQuantity: entry.previousQuantity,
          delta: -entry.quantity,
          newQuantity: entry.newQuantity,
          type: 'ORDER_DEDUCT' as const,
          reason: 'Order placement',
        })),
      })

      return order
    })
  }

  /**
   * 消费者确认页：只凭下单时返回的随机 token 查询，不暴露管理端接口。
   * token 只随创建订单响应返回一次，避免按订单号猜单。
   */
  async findForConfirmation(token: string) {
    this.ensureDb()
    const order = await this.prisma.order.findFirst({
      where: { confirmationToken: token, environment: 'LIVE' },
      include: {
        items: true,
        payments: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    })
    if (!order || !order.confirmationToken) throw new NotFoundException('Order not found')

    return {
      orderNumber: order.orderNumber,
      status: this.paymentDisplayForOrder(order),
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      currency: order.currency,
      subtotal: order.subtotal,
      shippingFee: order.shippingFee,
      totalAmount: order.totalAmount,
      createdAt: order.createdAt,
      paymentDueAt: order.paymentDueAt,
      shippingCity: order.shippingCity,
      shippingCountryCode: order.shippingCountryCode,
      checkout: order.payments[0]?.provider === 'STRIPE_CHECKOUT'
        ? {
            status: this.paymentDisplayForOrder(order),
            checkoutUrl: publicCheckoutUrl({
              paymentStatus: order.paymentStatus,
              fulfillmentStatus: order.fulfillmentStatus,
              invoiceStatus: order.payments[0].invoiceStatus,
              verificationStatus: order.payments[0].verificationStatus,
              refundStatus: order.payments[0].refundStatus,
              stripeCheckoutUrl: order.payments[0].stripeCheckoutUrl,
            }),
            mode: order.payments[0].stripeMode,
            paidAt: order.payments[0].paidAt,
          }
        : null,
      invoice: order.payments[0]
        ? {
            invoiceCurrency: order.payments[0].invoiceCurrency,
            expectedAmount: order.payments[0].expectedAmount,
            convertedAmount: order.payments[0].convertedAmount,
            exchangeRate: order.payments[0].exchangeRate,
            invoiceNumber: order.payments[0].invoiceNumber,
            invoiceUrl: publicInvoiceUrl({
              paymentStatus: order.paymentStatus,
              fulfillmentStatus: order.fulfillmentStatus,
              invoiceStatus: order.payments[0].invoiceStatus,
              verificationStatus: order.payments[0].verificationStatus,
              refundStatus: order.payments[0].refundStatus,
              invoiceUrl: order.payments[0].invoiceUrl,
            }),
            paidAt: order.payments[0].paidAt,
          }
        : null,
      items: order.items.map((item) => ({
        productNameSnapshot: item.productNameSnapshot,
        skuSnapshot: item.skuSnapshot,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineTotal: item.lineTotal,
      })),
    }
  }

  /**
   * P7 订单查询：必须同时匹配订单号与下单邮箱，避免仅凭订单号枚举。
   * 只返回消费者必要的状态/金额/明细，不下发 confirmationToken、内部备注或操作日志。
   */
  async findForLookup(orderNumber: string, email: string) {
    this.ensureDb()
    const normalizedNumber = orderNumber.trim()
    const normalizedEmail = email.trim().toLowerCase()
    const order = await this.prisma.order.findFirst({
      where: {
        environment: 'LIVE',
        orderNumber: { equals: normalizedNumber, mode: 'insensitive' },
        OR: [
          { shippingEmail: { equals: normalizedEmail, mode: 'insensitive' } },
          { customer: { email: { equals: normalizedEmail, mode: 'insensitive' } } },
        ],
      },
      include: {
        items: true,
        payments: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    })
    if (!order) throw new NotFoundException('Order not found')

    const latest = order.payments[0] ?? null
    const state = {
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      invoiceStatus: latest?.invoiceStatus ?? InvoiceStatus.NONE,
      verificationStatus: latest?.verificationStatus ?? PaymentVerificationStatus.UNVERIFIED,
      refundStatus: latest?.refundStatus ?? RefundStatus.NONE,
    }
    const invoiceUrl = latest
      ? publicInvoiceUrl({ ...state, invoiceUrl: latest.invoiceUrl })
      : null

    return {
      orderNumber: order.orderNumber,
      status: toPaymentDisplayStatus(state),
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      currency: order.currency,
      subtotal: order.subtotal,
      shippingFee: order.shippingFee,
      totalAmount: order.totalAmount,
      createdAt: order.createdAt,
      paymentDueAt: order.paymentDueAt,
      shippingCity: order.shippingCity,
      shippingCountryCode: order.shippingCountryCode,
      checkout: latest?.provider === 'STRIPE_CHECKOUT'
        ? {
            status: this.paymentDisplayForOrder(order),
            checkoutUrl: publicCheckoutUrl({
              ...state,
              stripeCheckoutUrl: latest.stripeCheckoutUrl,
            }),
            mode: latest.stripeMode,
            paidAt: latest.paidAt,
          }
        : null,
      invoice: latest
        ? {
            invoiceCurrency: latest.invoiceCurrency,
            expectedAmount: latest.expectedAmount,
            convertedAmount: latest.convertedAmount,
            exchangeRate: latest.exchangeRate,
            invoiceNumber: latest.invoiceNumber,
            invoiceUrl,
            paidAt: latest.paidAt,
          }
        : null,
      items: order.items.map((item) => ({
        productNameSnapshot: item.productNameSnapshot,
        skuSnapshot: item.skuSnapshot,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineTotal: item.lineTotal,
      })),
    }
  }

  /** 后台筛选条件复用：列表与 CSV 导出共用同一口径。 */
  private buildAdminWhere(query: {
    search?: string
    paymentStatus?: PaymentStatus
    fulfillmentStatus?: FulfillmentStatus
    environment: OrderEnvironmentFilter
    dateFrom?: Date
    dateTo?: Date
    minAmount?: number
    maxAmount?: number
  }): Prisma.OrderWhereInput {
    return {
      ...(query.search
        ? {
            OR: [
              { orderNumber: { contains: query.search, mode: 'insensitive' } },
              { customer: { email: { contains: query.search, mode: 'insensitive' } } },
              { items: { some: { productNameSnapshot: { contains: query.search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
      ...(query.environment === 'ALL'
        ? {}
        : { environment: query.environment as 'LIVE' | 'TEST' }),
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
      ...(query.fulfillmentStatus ? { fulfillmentStatus: query.fulfillmentStatus } : {}),
      ...(query.dateFrom || query.dateTo
        ? {
            createdAt: {
              ...(query.dateFrom ? { gte: query.dateFrom } : {}),
              ...(query.dateTo ? { lte: query.dateTo } : {}),
            },
          }
        : {}),
      ...(query.minAmount !== undefined || query.maxAmount !== undefined
        ? {
            totalAmount: {
              ...(query.minAmount !== undefined ? { gte: query.minAmount } : {}),
              ...(query.maxAmount !== undefined ? { lte: query.maxAmount } : {}),
            },
          }
        : {}),
    }
  }

  async findAllAdmin(query: {
    search?: string
    paymentStatus?: PaymentStatus
    fulfillmentStatus?: FulfillmentStatus
    environment: OrderEnvironmentFilter
    dateFrom?: Date
    dateTo?: Date
    minAmount?: number
    maxAmount?: number
    take: number
    skip: number
  }) {
    this.ensureDb()
    const where = this.buildAdminWhere(query)

    const rows = await this.prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: query.take,
      skip: query.skip,
      include: {
        customer: { select: { id: true, email: true, firstName: true, lastName: true, phone: true } },
        items: true,
      },
    })
    return rows.map((order) => ({ ...order, displayStatus: toDisplayStatus(order) }))
  }

  async countAdmin(query: {
    search?: string
    paymentStatus?: PaymentStatus
    fulfillmentStatus?: FulfillmentStatus
    environment: OrderEnvironmentFilter
    dateFrom?: Date
    dateTo?: Date
    minAmount?: number
    maxAmount?: number
  }) {
    this.ensureDb()
    return this.prisma.order.count({ where: this.buildAdminWhere(query) })
  }

  /** CSV 导出：与列表同一筛选口径，最多 1000 行，防止一次性拖库。 */
  async exportCsv(query: {
    search?: string
    paymentStatus?: PaymentStatus
    fulfillmentStatus?: FulfillmentStatus
    environment: OrderEnvironmentFilter
    dateFrom?: Date
    dateTo?: Date
    minAmount?: number
    maxAmount?: number
  }) {
    this.ensureDb()
    const rows = await this.prisma.order.findMany({
      where: this.buildAdminWhere(query),
      orderBy: { createdAt: 'desc' },
      take: 1000,
      include: {
        customer: { select: { email: true } },
        items: true,
      },
    })
    const escape = (value: unknown) => {
      const text = value === null || value === undefined ? '' : String(value)
      return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
    }
    const header = [
      'orderNumber', 'environment', 'customerEmail', 'createdAt',
      'paymentStatus', 'fulfillmentStatus', 'currency',
      'subtotal', 'discountAmount', 'shippingFee', 'taxAmount', 'totalAmount',
      'shippingFirstName', 'shippingLastName', 'shippingPhone',
      'shippingAddressLine1', 'shippingAddressLine2', 'shippingCity',
      'shippingProvince', 'shippingPostalCode', 'shippingCountryCode',
      'itemCount', 'notes',
    ]
    const lines = rows.map((order) =>
      [
        order.orderNumber, order.environment, order.customer?.email, order.createdAt.toISOString(),
        order.paymentStatus, order.fulfillmentStatus, order.currency,
        order.subtotal, order.discountAmount, order.shippingFee, order.taxAmount, order.totalAmount,
        order.shippingFirstName, order.shippingLastName, order.shippingPhone,
        order.shippingAddressLine1, order.shippingAddressLine2, order.shippingCity,
        order.shippingProvince, order.shippingPostalCode, order.shippingCountryCode,
        order.items.length, order.notes,
      ]
        .map(escape)
        .join(','),
    )
    return [header.join(','), ...lines].join('\r\n')
  }

  /** 管理员更新订单内部备注（不触碰金额与状态）。 */
  async updateNotes(id: string, notes: string | null) {
    this.ensureDb()
    const order = await this.prisma.order.findUnique({ where: { id }, select: { id: true } })
    if (!order) throw new NotFoundException('Order not found')
    await this.prisma.order.update({ where: { id }, data: { notes } })
    return this.findOneAdmin(id, 'ALL')
  }

  async findOneAdmin(id: string, environment: OrderEnvironmentFilter = 'ALL') {
    this.ensureDb()
    const order = await this.prisma.order.findFirst({
      where: {
        id,
        ...(environment === 'ALL' ? {} : { environment: environment as 'LIVE' | 'TEST' }),
      },
      include: {
        customer: { select: { id: true, email: true, firstName: true, lastName: true, phone: true } },
        items: true,
        payments: true,
        statusEvents: { orderBy: { createdAt: 'desc' } },
        stockMovements: { orderBy: { createdAt: 'desc' } },
      },
    })
    if (!order) throw new NotFoundException('Order not found')
    return { ...order, displayStatus: toDisplayStatus(order) }
  }

  /**
   * P6.2 幂等履约状态更新。
   * - 状态机只允许向前流转；相同状态为空操作，不写事件也不回补库存。
   * - 首次非 CANCELLED → CANCELLED：条件占用 + 库存回补 + 流水 + 事件在同一事务。
   * - inventoryRestoredAt 作为可靠标记，防止重复取消重复回补。
   */
  async updateFulfillmentStatus(
    id: string,
    status: FulfillmentStatus,
    operator?: { id?: string; email?: string },
  ) {
    this.ensureDb()

    const order = await this.prisma.order.findUnique({
      where: { id },
      select: {
        id: true,
        orderNumber: true,
        paymentStatus: true,
        fulfillmentStatus: true,
        inventoryRestoredAt: true,
        items: {
          where: { productId: { not: null } },
          select: { productId: true, quantity: true },
        },
      },
    })
    if (!order) throw new NotFoundException('Order not found')

    // 重复设置相同状态：幂等返回，绝不重复回补。
    if (order.fulfillmentStatus === status) return this.findOneAdmin(id, 'ALL')

    // P7：已确认收款的订单必须先登记真实退款，才允许取消，避免收款后无退款记录。
    if (status === 'CANCELLED' && order.paymentStatus === 'PAID') {
      throw new ConflictException('Refund the confirmed payment before cancelling this order')
    }

    assertTransition(order.fulfillmentStatus, status)

    const restoring =
      status === 'CANCELLED' && order.fulfillmentStatus !== 'CANCELLED' && !order.inventoryRestoredAt

    await this.prisma.$transaction(async (tx) => {
      const claimWhere: Prisma.OrderWhereInput = {
        id,
        fulfillmentStatus: order.fulfillmentStatus,
      }
      if (restoring) claimWhere.inventoryRestoredAt = null

      // 条件占用：并发取消时只有一个请求能进入回补分支。
      const claim = await tx.order.updateMany({
        where: claimWhere,
        data: {
          fulfillmentStatus: status,
          ...(restoring ? { inventoryRestoredAt: new Date() } : {}),
        },
      })
      if (claim.count !== 1) return

      if (restoring) {
        for (const item of order.items) {
          if (!item.productId) continue
          const before = await tx.inventory.findUnique({
            where: { productId: item.productId },
            select: { availableQuantity: true },
          })
          if (!before) {
            throw new ConflictException(`Inventory is missing for product ${item.productId}`)
          }

          const after = await tx.inventory.update({
            where: { productId: item.productId },
            data: { availableQuantity: { increment: item.quantity } },
            select: { availableQuantity: true },
          })
          const product = await tx.product.findUnique({
            where: { id: item.productId },
            select: { sku: true, supplierCode: true },
          })

          await tx.stockMovement.create({
            data: {
              productId: item.productId,
              skuSnapshot: product?.sku ?? product?.supplierCode ?? null,
              orderId: order.id,
              orderNumber: order.orderNumber,
              previousQuantity: before.availableQuantity,
              delta: item.quantity,
              newQuantity: after.availableQuantity,
              type: 'ORDER_RESTORE',
              reason: 'Order cancellation',
              operatorAdminId: operator?.id ?? null,
            },
          })
        }
      }

      await tx.orderStatusEvent.create({
        data: {
          orderId: order.id,
          fromStatus: order.fulfillmentStatus,
          toStatus: status,
          operatorAdminId: operator?.id ?? null,
          operatorEmail: operator?.email ?? null,
        },
      })
    })

    return this.findOneAdmin(id, 'ALL')
  }
}
