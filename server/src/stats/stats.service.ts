import { Injectable, ServiceUnavailableException } from '@nestjs/common'
import { Prisma, type PaymentStatus } from '@prisma/client'
import { PrismaService } from '../common/prisma.service'

/**
 * 财务与经营统计。
 * 口径（严格遵守业务规则）：
 * - 仅 LIVE 订单纳入正式统计；TEST 订单一律排除。
 * - 「总销售额」= 所有非取消 LIVE 订单的 totalAmount（含未支付，标注为「订单金额」）。
 * - 「实际已收款」= 仅 paymentStatus=PAID 的金额；未接入支付时恒为 0。
 * - 「退款金额」= 仅 paymentStatus=REFUNDED 的金额，单独统计。
 * - 未支付订单金额不计入实收。
 * - P7：人工 PayPal Invoice 收款已启用；paymentIntegrated 仍表示「自动 Checkout/回调」，
 *   因此保持 false，另用 manualPaymentEnabled / automatedPayment 明确区分。
 */
@Injectable()
export class StatsService {
  constructor(private readonly prisma: PrismaService) {}

  private ensureDb(): void {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Database is not configured or unavailable')
    }
  }

  async overview() {
    this.ensureDb()

    const liveWhere: Prisma.OrderWhereInput = { environment: 'LIVE' }

    // 支付未接入：系统从未收到真实付款回调，因此不存在 PAID / REFUNDED 订单。
    // 仍按状态字段计算，避免未来接入后统计口径错误。
    const grouped = await this.prisma.order.groupBy({
      by: ['paymentStatus', 'fulfillmentStatus'],
      where: liveWhere,
      _count: { _all: true },
      _sum: { totalAmount: true },
    })

    let totalOrders = 0
    let paidOrders = 0
    let pendingOrders = 0
    let cancelledOrders = 0
    let refundedOrders = 0
    let orderSales = 0 // 非取消订单金额合计（订单口径，不等于实收）
    let paidRevenue = 0 // 实收
    let refundedAmount = 0 // 退款

    for (const row of grouped) {
      const count = row._count._all
      const amount = row._sum.totalAmount ?? 0
      totalOrders += count

      const isCancelled = row.fulfillmentStatus === 'CANCELLED'
      if (isCancelled) cancelledOrders += count

      if (row.paymentStatus === 'PAID') {
        paidOrders += count
        paidRevenue += amount
      } else if (row.paymentStatus === 'REFUNDED') {
        refundedOrders += count
        refundedAmount += amount
      } else {
        pendingOrders += count
      }

      // 订单销售额：未取消订单的 totalAmount 合计
      if (!isCancelled) orderSales += amount
    }

    // P7 人工 Invoice 收款：只统计管理员确认过的真实到账，不把订单金额当现金。
    const manualPayments = await this.prisma.payment.findMany({
      where: { order: liveWhere },
      select: {
        currency: true,
        invoiceCurrency: true,
        expectedAmount: true,
        convertedAmount: true,
        receivedAmount: true,
        refundedAmount: true,
        paymentStatus: true,
        invoiceStatus: true,
        verificationStatus: true,
      },
    })
    const manualByCurrency = new Map<string, {
      currency: string
      invoices: number
      invoiceTotal: number
      confirmed: number
      refunded: number
      pending: number
    }>()
    for (const payment of manualPayments) {
      // Invoice 与到账金额按账单币种归集，避免跨币种订单账面混算。
      const row = manualByCurrency.get(payment.invoiceCurrency) ?? {
        currency: payment.invoiceCurrency,
        invoices: 0,
        invoiceTotal: 0,
        confirmed: 0,
        refunded: 0,
        pending: 0,
      }
      row.invoices += 1
      row.invoiceTotal += payment.convertedAmount ?? payment.expectedAmount
      if (payment.paymentStatus === 'PAID' || payment.paymentStatus === 'REFUNDED') {
        row.confirmed += payment.receivedAmount ?? 0
        row.refunded += payment.refundedAmount ?? 0
      } else if (payment.invoiceStatus === 'SENT') {
        row.pending += payment.convertedAmount ?? payment.expectedAmount
      }
      manualByCurrency.set(payment.invoiceCurrency, row)
    }

    // 商品销售排行（LIVE 订单明细，排除已取消订单）
    const topProducts = await this.prisma.$queryRaw<
      Array<{ productId: string | null; name: string; sku: string | null; units: bigint; revenue: bigint }>
    >(Prisma.sql`
      SELECT oi."productId" AS "productId",
             oi."productNameSnapshot" AS name,
             oi."skuSnapshot" AS sku,
             SUM(oi."quantity")::int AS units,
             SUM(oi."lineTotal")::int AS revenue
      FROM "OrderItem" oi
      JOIN "Order" o ON o."id" = oi."orderId"
      WHERE o."environment" = 'LIVE' AND o."fulfillmentStatus" <> 'CANCELLED'
      GROUP BY oi."productId", oi."productNameSnapshot", oi."skuSnapshot"
      ORDER BY units DESC, revenue DESC
      LIMIT 10
    `)

    // 客户购买排行
    const topCustomers = await this.prisma.$queryRaw<
      Array<{ customerId: string | null; email: string | null; orders: bigint; spent: bigint }>
    >(Prisma.sql`
      SELECT o."customerId" AS "customerId", c."email" AS email,
             COUNT(o."id")::int AS orders, SUM(o."totalAmount")::int AS spent
      FROM "Order" o
      LEFT JOIN "Customer" c ON c."id" = o."customerId"
      WHERE o."environment" = 'LIVE' AND o."fulfillmentStatus" <> 'CANCELLED'
      GROUP BY o."customerId", c."email"
      ORDER BY spent DESC, orders DESC
      LIMIT 10
    `)

    // 库存总量与价值（价格 × 可售数量；库存是商品维度，不区分 TEST/LIVE）
    const inventoryRows = await this.prisma.inventory.findMany({
      select: { availableQuantity: true, product: { select: { prices: { select: { amount: true } } } } },
    })
    let inventoryUnits = 0
    let inventoryValue = 0
    for (const inventory of inventoryRows) {
      const qty = inventory.availableQuantity
      const price = inventory.product.prices[0]?.amount ?? 0
      inventoryUnits += qty
      inventoryValue += qty * price
    }

    // 销售趋势：按天聚合 LIVE 非取消订单
    const trendRows = await this.prisma.$queryRaw<
      Array<{ day: string; orders: bigint; amount: bigint }>
    >(Prisma.sql`
      SELECT to_char(o."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
             COUNT(o."id")::int AS orders, SUM(o."totalAmount")::int AS amount
      FROM "Order" o
      WHERE o."environment" = 'LIVE' AND o."fulfillmentStatus" <> 'CANCELLED'
      GROUP BY day
      ORDER BY day
    `)

    const daily = trendRows.map((r) => ({ date: r.day, orders: Number(r.orders), amount: Number(r.amount) }))
    const weekly = this.rollup(daily, 'week')
    const monthly = this.rollup(daily, 'month')

    return {
      // 兼容 P6 口径：false = 无自动 Checkout/Webhook。P7 人工收款用下方字段表达。
      paymentIntegrated: false,
      manualPaymentEnabled: true,
      automatedPayment: false,
      paymentMode: 'PAYPAL_PERSONAL_INVOICE_MANUAL',
      manualPayments: {
        byCurrency: [...manualByCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
      },
      currency: 'USD',
      orders: {
        total: totalOrders,
        paid: paidOrders,
        pending: pendingOrders,
        cancelled: cancelledOrders,
        refunded: refundedOrders,
      },
      revenue: {
        // 订单金额口径（含未支付、不含已取消），不等于到账
        orderSales,
        // 实际已收款：只有真实 PAID 才计入；当前支付未接入恒为 0
        received: paidRevenue,
        refunded: refundedAmount,
      },
      inventory: {
        units: inventoryUnits,
        value: inventoryValue,
      },
      topProducts: topProducts.map((r) => ({
        productId: r.productId,
        name: r.name,
        sku: r.sku,
        units: Number(r.units),
        revenue: Number(r.revenue),
      })),
      topCustomers: topCustomers.map((r) => ({
        customerId: r.customerId,
        email: r.email,
        orders: Number(r.orders),
        spent: Number(r.spent),
      })),
      trends: { daily, weekly, monthly },
      // 转化率缺少流量数据源，如实返回 null，前端显示「暂无数据」
      conversionRate: null,
    }
  }

  private rollup(daily: Array<{ date: string; orders: number; amount: number }>, mode: 'week' | 'month') {
    const buckets = new Map<string, { orders: number; amount: number }>()
    for (const row of daily) {
      const date = new Date(`${row.date}T00:00:00Z`)
      let key: string
      if (mode === 'month') {
        key = row.date.slice(0, 7)
      } else {
        const day = date.getUTCDay()
        const monday = new Date(date)
        monday.setUTCDate(date.getUTCDate() - ((day + 6) % 7))
        key = monday.toISOString().slice(0, 10)
      }
      const bucket = buckets.get(key) ?? { orders: 0, amount: 0 }
      bucket.orders += row.orders
      bucket.amount += row.amount
      buckets.set(key, bucket)
    }
    return [...buckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, value]) => ({ period, ...value }))
  }
}
