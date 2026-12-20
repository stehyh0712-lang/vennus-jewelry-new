import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import {
  InvoiceStatus,
  PaymentStatus,
  PaymentVerificationStatus,
  Prisma,
  RefundStatus,
  WebhookStatus,
  type PaymentStatus as PaymentStatusType,
} from '@prisma/client'
import type Stripe from 'stripe'
import { AuditService } from '../audit/audit.service'
import { PrismaService } from '../common/prisma.service'
import { StripeProvider } from './stripe.provider'
import { publicCheckoutUrl, toCheckoutDisplayStatus } from './stripe-status'

const PROVIDER = 'STRIPE_CHECKOUT'

type WebhookResult = { received: true; duplicate: boolean; type?: string; action: string }

@Injectable()
export class StripeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripeProvider,
    private readonly audit: AuditService,
  ) {}

  private ensureReady(): void {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Database is not configured or unavailable')
    }
    if (!this.stripe.configured) {
      throw new ServiceUnavailableException(
        'Stripe is not configured. Set STRIPE_SECRET_KEY to enable online checkout.',
      )
    }
  }

  /** 消费者：凭下单时一次性 token 创建 Checkout Session；金额一律取服务端订单值。 */
  async createCheckoutSession(token: string) {
    this.ensureReady()
    const order = await this.prisma.order.findFirst({
      where: { confirmationToken: token, environment: 'LIVE' },
      include: { payments: { orderBy: { createdAt: 'desc' } } },
    })
    if (!order) throw new NotFoundException('Order not found')
    if (order.fulfillmentStatus === 'CANCELLED') throw new ConflictException('Order is cancelled')
    if (order.paymentStatus === PaymentStatus.PAID) {
      throw new ConflictException('Order is already paid')
    }

    // 幂等：已有可用 Checkout Session 时直接返回，不重复建单。
    const existing = order.payments.find(
      (payment) =>
        payment.provider === PROVIDER &&
        payment.stripeSessionId &&
        payment.paymentStatus === PaymentStatus.PENDING &&
        payment.invoiceStatus !== InvoiceStatus.CANCELLED,
    )
    if (existing?.stripeCheckoutUrl) {
      return {
        url: existing.stripeCheckoutUrl,
        sessionId: existing.stripeSessionId,
        orderNumber: order.orderNumber,
        amount: order.totalAmount,
        currency: order.currency,
        mode: existing.stripeMode ?? this.stripe.mode(),
        reused: true,
      }
    }

    const client = this.stripe.getClient()
    const mode = this.stripe.mode()
    let session: Stripe.Checkout.Session
    try {
      session = await client.checkout.sessions.create({
        mode: 'payment',
        client_reference_id: order.id,
        customer_email: order.shippingEmail ?? undefined,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: order.currency.toLowerCase(),
              unit_amount: order.totalAmount,
              product_data: {
                name: `Vennus Jewelry order ${order.orderNumber}`,
                description: 'Pearl jewelry order — secure checkout',
              },
            },
          },
        ],
        metadata: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          environment: order.environment,
          mode,
        },
        payment_intent_data: {
          metadata: {
            orderId: order.id,
            orderNumber: order.orderNumber,
          },
        },
        success_url: this.stripe.successUrl(token),
        cancel_url: this.stripe.cancelUrl(token),
        expires_at: undefined,
      })
    } catch (error) {
      throw new ServiceUnavailableException(
        `Unable to create Stripe Checkout Session: ${(error as Error).message}`,
      )
    }

    if (!session.url) {
      throw new ServiceUnavailableException('Stripe did not return a Checkout URL')
    }

    const payment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.payment.create({
        data: {
          orderId: order.id,
          provider: PROVIDER,
          providerPaymentId: session.id,
          currency: order.currency,
          invoiceCurrency: order.currency,
          expectedAmount: order.totalAmount,
          convertedAmount: order.totalAmount,
          invoiceStatus: InvoiceStatus.SENT,
          paymentStatus: PaymentStatus.PENDING,
          verificationStatus: PaymentVerificationStatus.UNVERIFIED,
          stripeSessionId: session.id,
          stripeCheckoutUrl: session.url,
          stripeMode: mode,
          internalNote: `Stripe Checkout Session ${session.id}`,
        },
      })
      await tx.paymentEvent.create({
        data: {
          paymentId: created.id,
          action: 'CHECKOUT_CREATED',
          summary: `Stripe Checkout Session created for ${order.orderNumber}`,
          metadata: { sessionId: session.id, mode, amount: order.totalAmount, currency: order.currency } as Prisma.InputJsonValue,
        },
      })
      return created
    })

    await this.audit
      .record({
        adminId: null,
        adminEmail: null,
        action: 'STRIPE_CHECKOUT_CREATED',
        resourceType: 'Payment',
        resourceId: payment.id,
        summary: `Checkout session created for ${order.orderNumber}`,
        metadata: { sessionId: session.id, orderId: order.id },
      })
      .catch(() => undefined)

    return {
      url: session.url,
      sessionId: session.id,
      orderNumber: order.orderNumber,
      amount: order.totalAmount,
      currency: order.currency,
      mode,
      reused: false,
    }
  }

  /** 消费者确认页/订单查询：返回 Stripe 付款状态，不暴露管理端信息。 */
  async publicCheckout(token: string) {
    const order = await this.prisma.order.findFirst({
      where: { confirmationToken: token, environment: 'LIVE' },
      include: { payments: { orderBy: { createdAt: 'desc' }, take: 1 } },
    })
    if (!order) throw new NotFoundException('Order not found')
    return this.checkoutView(order)
  }

  async publicCheckoutByOrder(orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, environment: 'LIVE' },
      include: { payments: { orderBy: { createdAt: 'desc' }, take: 1 } },
    })
    if (!order) throw new NotFoundException('Order not found')
    return this.checkoutView(order)
  }

  private checkoutView(order: {
    id: string
    orderNumber: string
    paymentStatus: PaymentStatusType
    fulfillmentStatus: Prisma.OrderGetPayload<object>['fulfillmentStatus']
    currency: string
    totalAmount: number
    confirmationToken: string | null
    payments: Array<{
      provider: string
      paymentStatus: PaymentStatusType
      invoiceStatus: InvoiceStatus
      verificationStatus: PaymentVerificationStatus
      refundStatus: RefundStatus
      stripeCheckoutUrl: string | null
      stripeMode: string | null
      stripePaymentIntentId: string | null
      paidAt: Date | null
      expectedAmount: number
      invoiceCurrency: string
    }>
  }) {
    const payment = order.payments.find((row) => row.provider === PROVIDER) ?? null
    const state = {
      paymentStatus: payment?.paymentStatus ?? PaymentStatus.PENDING,
      fulfillmentStatus: order.fulfillmentStatus,
      invoiceStatus: payment?.invoiceStatus ?? InvoiceStatus.NONE,
      verificationStatus: payment?.verificationStatus ?? PaymentVerificationStatus.UNVERIFIED,
      refundStatus: payment?.refundStatus ?? RefundStatus.NONE,
      stripeCheckoutUrl: payment?.stripeCheckoutUrl ?? null,
    }
    return {
      orderNumber: order.orderNumber,
      status: toCheckoutDisplayStatus(state),
      paymentStatus: order.paymentStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      currency: order.currency,
      amount: order.totalAmount,
      paidAt: payment?.paidAt ?? null,
      stripePaymentIntentId: payment?.stripePaymentIntentId ?? null,
      mode: payment?.stripeMode ?? null,
      checkoutUrl: publicCheckoutUrl(state),
      canStartCheckout:
        order.paymentStatus === PaymentStatus.PENDING &&
        order.fulfillmentStatus !== 'CANCELLED' &&
        !publicCheckoutUrl(state),
    }
  }

  /** Webhook 验签：原始 body + 签名，失败即拒绝，绝不信任未验签请求。 */
  verifyEvent(rawBody: Buffer, signature: string): Stripe.Event {
    if (!this.stripe.configured) {
      throw new ServiceUnavailableException('Stripe is not configured')
    }
    try {
      return this.stripe.getClient().webhooks.constructEvent(
        rawBody,
        signature,
        this.stripe.getWebhookSecret(),
      )
    } catch (error) {
      throw new BadRequestException(`Invalid Stripe signature: ${(error as Error).message}`)
    }
  }

  /** 幂等落库 + 业务处理；失败写 FAILED 事件，重放不会重复确认。 */
  async handleEvent(event: Stripe.Event): Promise<WebhookResult> {
    const provider = PROVIDER
    let record
    try {
      record = await this.prisma.paymentWebhookEvent.create({
        data: {
          provider,
          eventId: event.id,
          processingStatus: WebhookStatus.PENDING,
          payload: event as unknown as Prisma.InputJsonValue,
        },
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { received: true, duplicate: true, action: 'ignored_duplicate' }
      }
      throw error
    }

    try {
      const action = await this.applyEvent(event)
      await this.prisma.paymentWebhookEvent.update({
        where: { id: record.id },
        data: { processingStatus: WebhookStatus.PROCESSED, processedAt: new Date() },
      })
      return { received: true, duplicate: false, type: event.type, action }
    } catch (error) {
      await this.prisma.paymentWebhookEvent.update({
        where: { id: record.id },
        data: {
          processingStatus: WebhookStatus.FAILED,
          error: (error as Error).message.slice(0, 2000),
        },
      })
      throw error
    }
  }

  private async applyEvent(event: Stripe.Event): Promise<string> {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        return this.confirmFromSession(event.data.object as Stripe.Checkout.Session, event.id)
      case 'checkout.session.expired':
      case 'checkout.session.async_payment_failed':
        return this.expireSession(event.data.object as Stripe.Checkout.Session, event.id)
      case 'charge.refunded':
        return this.applyRefund(event.data.object as Stripe.Charge, event.id)
      default:
        return 'ignored_event_type'
    }
  }

  private async confirmFromSession(session: Stripe.Checkout.Session, eventId: string): Promise<string> {
    // 未真实到账不确认：async payment 未完成时不落 PAID。
    if (session.payment_status !== 'paid') return 'ignored_unpaid_session'

    const payment = await this.prisma.payment.findUnique({
      where: { stripeSessionId: session.id },
      include: { order: true },
    })
    if (!payment) throw new NotFoundException(`No payment linked to Stripe session ${session.id}`)
    if (payment.provider !== PROVIDER) throw new ConflictException('Payment provider mismatch')

    const amount = session.amount_total ?? 0
    const currency = (session.currency ?? '').toUpperCase()
    if (amount !== payment.expectedAmount || currency !== payment.currency) {
      await this.prisma.$transaction(async (tx) => {
        await tx.payment.update({
          where: { id: payment.id },
          data: { verificationStatus: PaymentVerificationStatus.MISMATCH },
        })
        await tx.paymentEvent.create({
          data: {
            paymentId: payment.id,
            action: 'STRIPE_MISMATCH',
            summary: 'Stripe amount or currency did not match the order',
            metadata: {
              expectedAmount: payment.expectedAmount,
              receivedAmount: amount,
              expectedCurrency: payment.currency,
              receivedCurrency: currency,
              eventId,
            } as Prisma.InputJsonValue,
          },
        })
      })
      await this.audit
        .record({
          adminId: null,
          adminEmail: null,
          action: 'STRIPE_PAYMENT_MISMATCH',
          resourceType: 'Payment',
          resourceId: payment.id,
          summary: 'Stripe amount/currency mismatch; payment not confirmed',
          metadata: { eventId, expectedAmount: payment.expectedAmount, receivedAmount: amount },
        })
        .catch(() => undefined)
      throw new ConflictException('Stripe amount or currency mismatch; payment was not confirmed')
    }

    if (payment.paymentStatus === PaymentStatus.PAID) return 'already_paid'

    const paymentIntentId =
      typeof session.payment_intent === 'string'
        ? session.payment_intent
        : (session.payment_intent?.id ?? null)
    const paidAt = new Date((session.created ?? Math.floor(Date.now() / 1000)) * 1000)

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.payment.updateMany({
        where: {
          id: payment.id,
          paymentStatus: { in: [PaymentStatus.PENDING, PaymentStatus.AUTHORIZED] },
          verificationStatus: { not: PaymentVerificationStatus.VERIFIED },
        },
        data: {
          paymentStatus: PaymentStatus.PAID,
          invoiceStatus: InvoiceStatus.PAID,
          verificationStatus: PaymentVerificationStatus.VERIFIED,
          receivedAmount: amount,
          stripePaymentIntentId: paymentIntentId,
          stripeEventId: eventId,
          paidAt,
          verifiedBy: 'stripe-webhook',
          verifiedAt: new Date(),
        },
      })
      if (claimed.count !== 1) return

      const orderClaim = await tx.order.updateMany({
        where: {
          id: payment.orderId,
          paymentStatus: PaymentStatus.PENDING,
          fulfillmentStatus: { not: 'CANCELLED' },
        },
        data: { paymentStatus: PaymentStatus.PAID },
      })
      if (orderClaim.count !== 1) {
        throw new ConflictException('Order is no longer awaiting payment')
      }
      await tx.paymentEvent.create({
        data: {
          paymentId: payment.id,
          action: 'PAYMENT_CONFIRMED_BY_STRIPE',
          summary: `Stripe payment confirmed for ${payment.order.orderNumber}`,
          metadata: {
            eventId,
            sessionId: session.id,
            paymentIntentId,
            amount,
            currency,
            paidAt: paidAt.toISOString(),
          } as Prisma.InputJsonValue,
        },
      })
    })

    await this.audit
      .record({
        adminId: null,
        adminEmail: null,
        action: 'STRIPE_PAYMENT_CONFIRMED',
        resourceType: 'Payment',
        resourceId: payment.id,
        summary: `Stripe payment confirmed for ${payment.order.orderNumber}`,
        metadata: { eventId, amount, currency },
      })
      .catch(() => undefined)
    return 'payment_confirmed'
  }

  private async expireSession(session: Stripe.Checkout.Session, eventId: string): Promise<string> {
    const payment = await this.prisma.payment.findUnique({ where: { stripeSessionId: session.id } })
    if (!payment || payment.paymentStatus !== PaymentStatus.PENDING) return 'ignored'
    if (payment.invoiceStatus === InvoiceStatus.CANCELLED) return 'already_expired'

    await this.prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          invoiceStatus: InvoiceStatus.CANCELLED,
          paymentStatus: PaymentStatus.FAILED,
          stripeEventId: eventId,
        },
      })
      await tx.paymentEvent.create({
        data: {
          paymentId: payment.id,
          action: 'CHECKOUT_EXPIRED',
          summary: 'Stripe Checkout Session expired without payment',
          metadata: { eventId, sessionId: session.id },
        },
      })
    })
    return 'checkout_expired'
  }

  private async applyRefund(charge: Stripe.Charge, eventId: string): Promise<string> {
    const paymentIntentId =
      typeof charge.payment_intent === 'string'
        ? charge.payment_intent
        : (charge.payment_intent?.id ?? null)
    if (!paymentIntentId) return 'ignored_no_payment_intent'

    const payment = await this.prisma.payment.findUnique({
      where: { stripePaymentIntentId: paymentIntentId },
      include: { order: true },
    })
    if (!payment) throw new NotFoundException('No payment linked to Stripe refund')
    if (payment.paymentStatus !== PaymentStatus.PAID && payment.paymentStatus !== PaymentStatus.REFUNDED) {
      return 'ignored_unpaid_refund'
    }

    const refunded = charge.amount_refunded ?? 0
    const refundId = charge.refunds?.data?.[0]?.id ?? null
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          refundStatus: RefundStatus.COMPLETED,
          refundedAmount: refunded,
          refundTransactionId: refundId,
          refundedAt: new Date(),
          paymentStatus: PaymentStatus.REFUNDED,
          stripeEventId: eventId,
        },
      })
      await tx.order.update({
        where: { id: payment.orderId },
        data: { paymentStatus: PaymentStatus.REFUNDED },
      })
      await tx.paymentEvent.create({
        data: {
          paymentId: payment.id,
          action: 'PAYMENT_REFUNDED_BY_STRIPE',
          summary: `Stripe refund recorded for ${payment.order.orderNumber}`,
          metadata: { eventId, refunded, refundId } as Prisma.InputJsonValue,
        },
      })
    })
    await this.audit
      .record({
        adminId: null,
        adminEmail: null,
        action: 'STRIPE_PAYMENT_REFUNDED',
        resourceType: 'Payment',
        resourceId: payment.id,
        summary: `Stripe refund recorded for ${payment.order.orderNumber}`,
        metadata: { eventId, refunded },
      })
      .catch(() => undefined)
    return 'refund_recorded'
  }

  /** 后台：Stripe 支付列表与统计，只读；不再提供人工确认入口。 */
  async adminList(query: {
    environment?: 'LIVE' | 'TEST' | 'ALL'
    paymentStatus?: PaymentStatusType
    search?: string
    take: number
    skip: number
  }) {
    this.ensureReady()
    const where: Prisma.PaymentWhereInput = {
      provider: PROVIDER,
      ...(query.environment && query.environment !== 'ALL'
        ? { order: { environment: query.environment } }
        : {}),
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
      ...(query.search
        ? {
            OR: [
              { stripeSessionId: { contains: query.search, mode: 'insensitive' } },
              { stripePaymentIntentId: { contains: query.search, mode: 'insensitive' } },
              { order: { orderNumber: { contains: query.search, mode: 'insensitive' } } },
              { order: { shippingEmail: { contains: query.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    }
    const [rows, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: query.take,
        skip: query.skip,
        include: {
          order: {
            select: {
              orderNumber: true,
              environment: true,
              currency: true,
              totalAmount: true,
              fulfillmentStatus: true,
              shippingEmail: true,
              customer: { select: { email: true } },
            },
          },
          events: { orderBy: { createdAt: 'desc' }, take: 20 },
        },
      }),
      this.prisma.payment.count({ where }),
    ])
    return {
      total,
      payments: rows.map((payment) => ({
        id: payment.id,
        orderNumber: payment.order.orderNumber,
        environment: payment.order.environment,
        customerEmail: payment.order.shippingEmail ?? payment.order.customer?.email ?? null,
        amount: payment.expectedAmount,
        currency: payment.currency,
        paymentStatus: payment.paymentStatus,
        refundStatus: payment.refundStatus,
        refundedAmount: payment.refundedAmount,
        stripeSessionId: payment.stripeSessionId,
        stripePaymentIntentId: payment.stripePaymentIntentId,
        stripeMode: payment.stripeMode,
        paidAt: payment.paidAt,
        createdAt: payment.createdAt,
        displayStatus: toCheckoutDisplayStatus({
          paymentStatus: payment.paymentStatus,
          fulfillmentStatus: payment.order.fulfillmentStatus,
          invoiceStatus: payment.invoiceStatus,
          verificationStatus: payment.verificationStatus,
          refundStatus: payment.refundStatus,
        }),
        events: payment.events,
      })),
    }
  }

  async adminFinance() {
    this.ensureReady()
    const payments = await this.prisma.payment.findMany({
      where: { provider: PROVIDER, order: { environment: 'LIVE' } },
      select: {
        expectedAmount: true,
        currency: true,
        paymentStatus: true,
        refundStatus: true,
        receivedAmount: true,
        refundedAmount: true,
        stripeMode: true,
      },
    })
    const byCurrency = new Map<
      string,
      { currency: string; sessions: number; authorized: number; refunded: number; pending: number }
    >()
    for (const payment of payments) {
      const row = byCurrency.get(payment.currency) ?? {
        currency: payment.currency,
        sessions: 0,
        authorized: 0,
        refunded: 0,
        pending: 0,
      }
      row.sessions += 1
      if (payment.paymentStatus === PaymentStatus.PAID) row.authorized += payment.receivedAmount ?? 0
      if (payment.paymentStatus === PaymentStatus.REFUNDED) row.refunded += payment.refundedAmount ?? 0
      if (payment.paymentStatus === PaymentStatus.PENDING) row.pending += payment.expectedAmount
      byCurrency.set(payment.currency, row)
    }
    return {
      provider: PROVIDER,
      automatedCheckout: true,
      mode: this.stripe.mode(),
      configured: this.stripe.configured,
      byCurrency: [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    }
  }
}
