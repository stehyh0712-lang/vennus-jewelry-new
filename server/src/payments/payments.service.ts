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
  type FulfillmentStatus,
} from '@prisma/client'
import type { AdminPayload } from '../auth/decorators/current-admin.decorator'
import { AuditService } from '../audit/audit.service'
import { type OrderEnvironmentFilter } from '../common/order-environment'
import { PrismaService } from '../common/prisma.service'
import { OrdersService } from '../orders/orders.service'
import type {
  AttachInvoiceDto,
  CorrectTransactionIdDto,
  MarkMismatchDto,
  RecordRefundDto,
  UpdateInvoiceDto,
  UpdatePaymentNoteDto,
  VerifyPaymentDto,
} from './payment.dto'
import {
  publicInvoiceUrl,
  toPaymentDisplayStatus,
  type PaymentStateInput,
} from './payment-status'

const PROVIDER = 'PAYPAL_PERSONAL_INVOICE'

type Admin = Pick<AdminPayload, 'sub' | 'email'> | undefined

function expectedToPay(payment: { convertedAmount: number | null; expectedAmount: number }) {
  return payment.convertedAmount ?? payment.expectedAmount
}

function settleDate(value: string): Date {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new BadRequestException('Invalid date-time')
  return date
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly orders: OrdersService,
  ) {}

  private ensureDb(): void {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Database is not configured or unavailable')
    }
  }

  private actor(admin: Admin) {
    return { id: admin?.sub ?? null, email: admin?.email ?? null }
  }

  private async recordEvent(
    tx: Prisma.TransactionClient,
    paymentId: string,
    admin: Admin,
    action: string,
    summary: string,
    metadata?: Record<string, unknown>,
  ) {
    const actor = this.actor(admin)
    await tx.paymentEvent.create({
      data: {
        paymentId,
        adminId: actor.id,
        adminEmail: actor.email,
        action,
        summary,
        ...(metadata ? { metadata: metadata as Prisma.InputJsonValue } : {}),
      },
    })
  }

  private async writeAudit(
    admin: Admin,
    action: string,
    resourceId: string,
    summary: string,
    metadata?: Record<string, unknown>,
  ) {
    const actor = this.actor(admin)
    await this.audit
      .record({
        adminId: actor.id,
        adminEmail: actor.email,
        action,
        resourceType: 'Payment',
        resourceId,
        summary,
        metadata: metadata ?? null,
      })
      .catch(() => undefined)
  }

  private decorateState(
    state: PaymentStateInput & { invoiceUrl: string | null },
  ) {
    return {
      displayStatus: toPaymentDisplayStatus(state),
      publicInvoiceUrl: publicInvoiceUrl(state),
    }
  }

  private decorate(payment: {
    paymentStatus: PaymentStatus
    invoiceStatus: InvoiceStatus
    verificationStatus: PaymentVerificationStatus
    refundStatus: RefundStatus
    invoiceUrl: string | null
    order: { fulfillmentStatus: FulfillmentStatus }
  }) {
    return this.decorateState({
      paymentStatus: payment.paymentStatus,
      fulfillmentStatus: payment.order.fulfillmentStatus,
      invoiceStatus: payment.invoiceStatus,
      verificationStatus: payment.verificationStatus,
      refundStatus: payment.refundStatus,
      invoiceUrl: payment.invoiceUrl,
    })
  }

  private includeOrder() {
    return {
      order: {
        select: {
          id: true,
          orderNumber: true,
          currency: true,
          totalAmount: true,
          paymentStatus: true,
          fulfillmentStatus: true,
          environment: true,
          paymentDueAt: true,
          createdAt: true,
          shippingEmail: true,
          customer: { select: { email: true, firstName: true, lastName: true } },
          items: { select: { productNameSnapshot: true, quantity: true, lineTotal: true } },
        },
      },
      events: { orderBy: { createdAt: 'desc' as const }, take: 50 },
    }
  }

  private async getPayment(id: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { id },
      include: this.includeOrder(),
    })
    if (!payment) throw new NotFoundException('Payment record not found')
    return payment
  }

  async listPendingOrders(query: { environment?: OrderEnvironmentFilter; take: number; skip: number }) {
    this.ensureDb()
    const environment = query.environment ?? 'LIVE'
    const where: Prisma.OrderWhereInput = {
      paymentStatus: 'PENDING',
      fulfillmentStatus: { not: 'CANCELLED' },
      ...(environment === 'ALL' ? {} : { environment: environment as 'LIVE' | 'TEST' }),
    }
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        take: query.take,
        skip: query.skip,
        include: {
          customer: { select: { email: true, firstName: true, lastName: true } },
          items: { select: { productNameSnapshot: true, quantity: true, lineTotal: true } },
          payments: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
      }),
      this.prisma.order.count({ where }),
    ])
    return {
      total,
      orders: rows.map((order) => ({
        id: order.id,
        orderNumber: order.orderNumber,
        environment: order.environment,
        currency: order.currency,
        totalAmount: order.totalAmount,
        createdAt: order.createdAt,
        paymentDueAt: order.paymentDueAt,
        customerEmail: order.shippingEmail ?? order.customer?.email ?? null,
        items: order.items,
        payment: order.payments[0]
          ? {
              id: order.payments[0].id,
              ...this.decorateState({
                paymentStatus: order.payments[0].paymentStatus,
                fulfillmentStatus: order.fulfillmentStatus,
                invoiceStatus: order.payments[0].invoiceStatus,
                verificationStatus: order.payments[0].verificationStatus,
                refundStatus: order.payments[0].refundStatus,
                invoiceUrl: order.payments[0].invoiceUrl,
              }),
            }
          : null,
      })),
    }
  }

  async listPayments(query: {
    environment?: OrderEnvironmentFilter
    paymentStatus?: PaymentStatus
    invoiceStatus?: InvoiceStatus
    verificationStatus?: PaymentVerificationStatus
    search?: string
    take: number
    skip: number
  }) {
    this.ensureDb()
    const environment = query.environment ?? 'LIVE'
    const search = query.search?.trim()
    const where: Prisma.PaymentWhereInput = {
      ...(environment === 'ALL' ? {} : { order: { environment: environment as 'LIVE' | 'TEST' } }),
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
      ...(query.invoiceStatus ? { invoiceStatus: query.invoiceStatus } : {}),
      ...(query.verificationStatus ? { verificationStatus: query.verificationStatus } : {}),
      ...(search
        ? {
            OR: [
              { invoiceNumber: { contains: search, mode: 'insensitive' } },
              { paypalTransactionId: { contains: search, mode: 'insensitive' } },
              { order: { orderNumber: { contains: search, mode: 'insensitive' } } },
              { order: { shippingEmail: { contains: search, mode: 'insensitive' } } },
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
        include: this.includeOrder(),
      }),
      this.prisma.payment.count({ where }),
    ])
    return {
      total,
      payments: rows.map((payment) => ({ ...payment, ...this.decorate(payment) })),
    }
  }

  async getById(id: string) {
    this.ensureDb()
    const payment = await this.getPayment(id)
    return { ...payment, ...this.decorate(payment) }
  }

  async getByOrderId(orderId: string) {
    this.ensureDb()
    const payment = await this.prisma.payment.findFirst({
      where: { orderId },
      orderBy: { createdAt: 'desc' },
      include: this.includeOrder(),
    })
    if (!payment) throw new NotFoundException('Payment record not found')
    return { ...payment, ...this.decorate(payment) }
  }

  /** 管理员关联真实 Invoice。金额与币种分开记录，跨币种必须手工提供汇率与换算金额。 */
  async attachInvoice(orderId: string, dto: AttachInvoiceDto, admin: Admin) {
    this.ensureDb()
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { payments: { orderBy: { createdAt: 'desc' } } },
    })
    if (!order) throw new NotFoundException('Order not found')
    if (order.fulfillmentStatus === 'CANCELLED') throw new ConflictException('Order is cancelled')
    if (order.paymentStatus !== 'PENDING') throw new ConflictException('Order is not awaiting payment')

    const activeInvoice = order.payments.find(
      (payment) => payment.invoiceNumber && payment.invoiceStatus !== 'CANCELLED',
    )
    if (activeInvoice) throw new ConflictException('An active invoice is already linked to this order')

    const crossCurrency = dto.invoiceCurrency !== order.currency
    if (crossCurrency && (!dto.exchangeRate || !dto.convertedAmount)) {
      throw new BadRequestException('Cross-currency invoice requires exchangeRate and convertedAmount')
    }
    if (!crossCurrency && dto.convertedAmount && dto.convertedAmount !== order.totalAmount) {
      throw new BadRequestException('Same-currency invoice amount must equal the order total')
    }

    let result
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const payment = await tx.payment.create({
          data: {
            orderId,
            provider: PROVIDER,
            invoiceNumber: dto.invoiceNumber,
            invoiceUrl: dto.invoiceUrl,
            currency: order.currency,
            invoiceCurrency: dto.invoiceCurrency,
            expectedAmount: order.totalAmount,
            exchangeRate: crossCurrency ? dto.exchangeRate : null,
            convertedAmount: crossCurrency ? dto.convertedAmount : order.totalAmount,
            invoiceStatus: InvoiceStatus.CREATED,
            paymentStatus: PaymentStatus.PENDING,
            verificationStatus: PaymentVerificationStatus.UNVERIFIED,
            invoiceCreatedAt: new Date(),
            internalNote: dto.internalNote ?? null,
          },
        })
        await this.recordEvent(
          tx,
          payment.id,
          admin,
          'INVOICE_ATTACHED',
          `Invoice ${dto.invoiceNumber} linked to ${order.orderNumber}`,
          { invoiceCurrency: dto.invoiceCurrency, crossCurrency, convertedAmount: crossCurrency ? dto.convertedAmount : order.totalAmount },
        )
        return payment
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('This invoice number or PayPal invoice URL is already linked to another order')
      }
      throw error
    }
    await this.writeAudit(
      admin,
      'PAYMENT_INVOICE_ATTACHED',
      result.id,
      `Invoice ${dto.invoiceNumber} linked to ${order.orderNumber}`,
      { orderId, invoiceCurrency: dto.invoiceCurrency },
    )
    return this.getById(result.id)
  }

  async updateInvoice(id: string, dto: UpdateInvoiceDto, admin: Admin) {
    this.ensureDb()
    const payment = await this.getPayment(id)
    if (payment.order.fulfillmentStatus === 'CANCELLED') throw new ConflictException('Order is cancelled')
    if (payment.paymentStatus === 'PAID') throw new ConflictException('Payment is already confirmed')
    if (!payment.invoiceNumber || !payment.invoiceUrl) throw new ConflictException('Invoice is not linked yet')

    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.payment.update({
        where: { id },
        data: {
          invoiceStatus: dto.invoiceStatus as InvoiceStatus,
          ...(dto.invoiceStatus === 'SENT' && !payment.invoiceSentAt ? { invoiceSentAt: new Date() } : {}),
          ...(dto.internalNote !== undefined ? { internalNote: dto.internalNote } : {}),
        },
      })
      await this.recordEvent(
        tx,
        id,
        admin,
        'INVOICE_STATUS',
        `Invoice status -> ${dto.invoiceStatus}`,
        { invoiceStatus: dto.invoiceStatus },
      )
      return updated
    })
    await this.writeAudit(admin, 'PAYMENT_INVOICE_STATUS', id, `Invoice status -> ${dto.invoiceStatus}`, {
      invoiceStatus: dto.invoiceStatus,
    })
    return this.getById(result.id)
  }

  /** 金额/币种/交易号任一不一致时，先落 mismatch 审计，再阻止确认。 */
  private async rejectMismatch(
    paymentId: string,
    admin: Admin,
    reason: string,
    detail: Record<string, unknown>,
  ): Promise<never> {
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: paymentId },
        data: { verificationStatus: PaymentVerificationStatus.MISMATCH },
      })
      await this.recordEvent(tx, paymentId, admin, 'PAYMENT_MISMATCH', reason, detail)
    })
    await this.writeAudit(admin, 'PAYMENT_MISMATCH', paymentId, reason, detail)
    throw new ConflictException(reason)
  }

  async verifyPayment(id: string, dto: VerifyPaymentDto, admin: Admin) {
    this.ensureDb()
    const payment = await this.getPayment(id)

    if (payment.order.fulfillmentStatus === 'CANCELLED') throw new ConflictException('Order is cancelled')
    if (payment.paymentStatus === 'PAID' || payment.paymentStatus === 'REFUNDED') {
      throw new ConflictException('Payment has already been confirmed')
    }
    if (payment.paymentStatus !== 'PENDING') throw new ConflictException('Payment cannot be confirmed')
    if (payment.invoiceStatus !== 'SENT' && payment.invoiceStatus !== 'PAID') {
      throw new ConflictException('Invoice must be marked as sent before confirmation')
    }
    if (!payment.invoiceNumber || !payment.invoiceUrl) throw new ConflictException('Invoice is not linked yet')

    const due = expectedToPay(payment)
    if (dto.receivedCurrency !== payment.invoiceCurrency) {
      await this.rejectMismatch(id, admin, 'Received currency does not match the invoice currency', {
        expectedCurrency: payment.invoiceCurrency,
        receivedCurrency: dto.receivedCurrency,
      })
    }
    if (dto.receivedAmount !== due) {
      await this.rejectMismatch(id, admin, 'Received amount does not match the invoice amount', {
        expectedAmount: due,
        receivedAmount: dto.receivedAmount,
      })
    }

    const duplicate = await this.prisma.payment.findFirst({
      where: {
        provider: PROVIDER,
        paypalTransactionId: dto.paypalTransactionId,
        id: { not: id },
      },
      select: { id: true, orderId: true },
    })
    if (duplicate) {
      await this.rejectMismatch(id, admin, 'PayPal transaction id is already linked to another order', {
        paypalTransactionId: dto.paypalTransactionId,
        linkedPaymentId: duplicate.id,
      })
    }

    const paidAt = settleDate(dto.paidAt)
    const actor = this.actor(admin)
    try {
      await this.prisma.$transaction(async (tx) => {
        const claim = await tx.payment.updateMany({
          where: {
            id,
            paymentStatus: PaymentStatus.PENDING,
            verificationStatus: { not: PaymentVerificationStatus.VERIFIED },
          },
          data: {
            paymentStatus: PaymentStatus.PAID,
            invoiceStatus: InvoiceStatus.PAID,
            verificationStatus: PaymentVerificationStatus.VERIFIED,
            paypalTransactionId: dto.paypalTransactionId,
            receivedAmount: dto.receivedAmount,
            paidAt,
            verifiedByAdminId: actor.id,
            verifiedBy: actor.email,
            verifiedAt: new Date(),
            ...(dto.internalNote !== undefined && dto.internalNote !== null
              ? { internalNote: dto.internalNote }
              : {}),
          },
        })
        if (claim.count !== 1) throw new ConflictException('Payment was already confirmed')

        const orderClaim = await tx.order.updateMany({
          where: {
            id: payment.orderId,
            paymentStatus: PaymentStatus.PENDING,
            fulfillmentStatus: { not: 'CANCELLED' },
          },
          data: { paymentStatus: PaymentStatus.PAID },
        })
        if (orderClaim.count !== 1) throw new ConflictException('Order is no longer awaiting payment')

        await this.recordEvent(
          tx,
          id,
          admin,
          'PAYMENT_CONFIRMED',
          `Payment confirmed for ${payment.order.orderNumber}`,
          {
            paypalTransactionId: dto.paypalTransactionId,
            receivedAmount: dto.receivedAmount,
            receivedCurrency: dto.receivedCurrency,
            paidAt: paidAt.toISOString(),
          },
        )
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('PayPal transaction id is already linked to another payment')
      }
      throw error
    }

    await this.writeAudit(admin, 'PAYMENT_CONFIRMED', id, `Payment confirmed for ${payment.order.orderNumber}`, {
      paypalTransactionId: dto.paypalTransactionId,
      receivedAmount: dto.receivedAmount,
    })
    return this.getById(id)
  }

  /** 管理员纠错：只改交易号，不触碰金额/状态；旧值与原因全部进入不可变事件与审计。 */
  async correctTransactionId(id: string, dto: CorrectTransactionIdDto, admin: Admin) {
    this.ensureDb()
    const payment = await this.getPayment(id)
    if (payment.paymentStatus !== PaymentStatus.PAID && payment.paymentStatus !== PaymentStatus.REFUNDED) {
      throw new ConflictException('Only a confirmed payment can have its transaction id corrected')
    }
    if (payment.paypalTransactionId === dto.paypalTransactionId) {
      throw new BadRequestException('Corrected transaction id must be different')
    }
    const duplicate = await this.prisma.payment.findFirst({
      where: {
        provider: PROVIDER,
        paypalTransactionId: dto.paypalTransactionId,
        id: { not: id },
      },
      select: { id: true, orderId: true },
    })
    if (duplicate) {
      throw new ConflictException('PayPal transaction id is already linked to another order')
    }

    const previous = payment.paypalTransactionId
    const actor = this.actor(admin)
    try {
      await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.payment.updateMany({
          where: { id, paypalTransactionId: previous },
          data: {
            paypalTransactionId: dto.paypalTransactionId,
            verifiedByAdminId: actor.id,
            verifiedBy: actor.email,
            verifiedAt: new Date(),
          },
        })
        if (claimed.count !== 1) throw new ConflictException('Payment transaction id was changed concurrently')
        await this.recordEvent(tx, id, admin, 'PAYMENT_TRANSACTION_CORRECTED', dto.reason, {
          previousTransactionId: previous,
          paypalTransactionId: dto.paypalTransactionId,
          reason: dto.reason,
        })
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('PayPal transaction id is already linked to another payment')
      }
      throw error
    }
    await this.writeAudit(admin, 'PAYMENT_TRANSACTION_CORRECTED', id, dto.reason, {
      previousTransactionId: previous,
      paypalTransactionId: dto.paypalTransactionId,
    })
    return this.getById(id)
  }

  async markMismatch(id: string, dto: MarkMismatchDto, admin: Admin) {
    this.ensureDb()
    const payment = await this.getPayment(id)
    if (payment.verificationStatus === PaymentVerificationStatus.VERIFIED) {
      throw new ConflictException('Verified payment cannot be marked as mismatch')
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id },
        data: { verificationStatus: PaymentVerificationStatus.MISMATCH },
      })
      await this.recordEvent(tx, id, admin, 'PAYMENT_MISMATCH', dto.reason, { reason: dto.reason })
    })
    await this.writeAudit(admin, 'PAYMENT_MISMATCH', id, dto.reason)
    return this.getById(id)
  }

  async recordRefund(id: string, dto: RecordRefundDto, admin: Admin) {
    this.ensureDb()
    const payment = await this.getPayment(id)
    if (payment.paymentStatus !== PaymentStatus.PAID && payment.paymentStatus !== PaymentStatus.REFUNDED) {
      throw new ConflictException('Only a confirmed payment can be refunded')
    }
    if (dto.refundStatus === 'COMPLETED' && dto.refundedAmount && dto.refundedAmount > expectedToPay(payment)) {
      throw new ConflictException('Refunded amount exceeds the received amount')
    }

    const refundedAt = dto.refundedAt ? settleDate(dto.refundedAt) : null
    const actor = this.actor(admin)
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id },
        data: {
          refundStatus: dto.refundStatus as RefundStatus,
          ...(dto.refundedAmount !== undefined && dto.refundedAmount !== null
            ? { refundedAmount: dto.refundedAmount }
            : {}),
          ...(dto.refundTransactionId ? { refundTransactionId: dto.refundTransactionId } : {}),
          ...(refundedAt ? { refundedAt } : {}),
          ...(dto.internalNote !== undefined ? { internalNote: dto.internalNote } : {}),
          ...(dto.refundStatus === 'COMPLETED'
            ? { paymentStatus: PaymentStatus.REFUNDED, verifiedByAdminId: actor.id, verifiedBy: actor.email, verifiedAt: new Date() }
            : {}),
        },
      })
      if (dto.refundStatus === 'COMPLETED') {
        await tx.order.update({ where: { id: payment.orderId }, data: { paymentStatus: PaymentStatus.REFUNDED } })
      }
      await this.recordEvent(tx, id, admin, 'PAYMENT_REFUND', `Refund status -> ${dto.refundStatus}`, {
        refundStatus: dto.refundStatus,
        refundedAmount: dto.refundedAmount ?? null,
        refundTransactionId: dto.refundTransactionId ?? null,
      })
    })
    await this.writeAudit(admin, 'PAYMENT_REFUND', id, `Refund status -> ${dto.refundStatus}`, {
      refundStatus: dto.refundStatus,
      refundedAmount: dto.refundedAmount ?? null,
    })
    return this.getById(id)
  }

  async updateNote(id: string, dto: UpdatePaymentNoteDto, admin: Admin) {
    this.ensureDb()
    const payment = await this.getPayment(id)
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.update({ where: { id }, data: { internalNote: dto.internalNote } })
      await this.recordEvent(tx, id, admin, 'PAYMENT_NOTE', 'Internal note updated')
    })
    await this.writeAudit(admin, 'PAYMENT_NOTE', id, 'Payment internal note updated')
    return this.getById(payment.id)
  }

  /** 人工释放超时未付款订单库存：复用 P6.2 的幂等取消逻辑。 */
  async expireUnpaidOrders(admin: Admin) {
    this.ensureDb()
    const now = new Date()
    const due = await this.prisma.order.findMany({
      where: {
        paymentStatus: PaymentStatus.PENDING,
        fulfillmentStatus: { not: 'CANCELLED' },
        paymentDueAt: { not: null, lt: now },
      },
      select: { id: true, orderNumber: true },
      orderBy: { paymentDueAt: 'asc' },
      take: 100,
    })
    const processed: Array<{ orderId: string; orderNumber: string; status: 'CANCELLED' }> = []
    for (const order of due) {
      await this.orders.updateFulfillmentStatus(order.id, 'CANCELLED', {
        id: admin?.sub,
        email: admin?.email,
      })
      processed.push({ orderId: order.id, orderNumber: order.orderNumber, status: 'CANCELLED' })
    }
    if (processed.length) {
      await this.writeAudit(
        admin,
        'PAYMENT_EXPIRE_UNPAID',
        'batch',
        `Released inventory for ${processed.length} expired unpaid order(s)`,
        { orders: processed.map((item) => item.orderNumber) },
      )
    }
    return { released: processed.length, orders: processed }
  }

  /** LIVE 订单支付财务汇总：TEST 一律排除，金额均为整数最小货币单位。 */
  async financeSummary() {
    this.ensureDb()
    const payments = await this.prisma.payment.findMany({
      where: { order: { environment: 'LIVE' } },
      include: {
        order: { select: { orderNumber: true, environment: true, fulfillmentStatus: true } },
      },
      orderBy: { createdAt: 'desc' },
    })
    const unpaid = await this.prisma.order.count({
      where: { environment: 'LIVE', paymentStatus: 'PENDING', fulfillmentStatus: { not: 'CANCELLED' } },
    })

    const byCurrency = new Map<string, {
      currency: string
      invoices: number
      invoiceTotal: number
      confirmed: number
      refunded: number
      pendingReconciliation: number
    }>()
    for (const payment of payments) {
      // 账单金额与实际到账属于 invoiceCurrency，不能混入订单展示币种。
      const row = byCurrency.get(payment.invoiceCurrency) ?? {
        currency: payment.invoiceCurrency,
        invoices: 0,
        invoiceTotal: 0,
        confirmed: 0,
        refunded: 0,
        pendingReconciliation: 0,
      }
      row.invoices += 1
      row.invoiceTotal += expectedToPay(payment)
      if (payment.paymentStatus === 'PAID' || payment.paymentStatus === 'REFUNDED') {
        row.confirmed += payment.receivedAmount ?? 0
        row.refunded += payment.refundedAmount ?? 0
      } else if (payment.invoiceStatus === 'SENT') {
        row.pendingReconciliation += expectedToPay(payment)
      }
      byCurrency.set(payment.currency, row)
    }

    return {
      provider: PROVIDER,
      automatedCheckout: false,
      unpaidOrders: unpaid,
      byCurrency: [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
      reconciliation: payments.map((payment) => ({
        paymentId: payment.id,
        orderNumber: payment.order.orderNumber,
        invoiceNumber: payment.invoiceNumber,
        orderCurrency: payment.currency,
        invoiceCurrency: payment.invoiceCurrency,
        expectedAmount: payment.expectedAmount,
        convertedAmount: payment.convertedAmount,
        receivedAmount: payment.receivedAmount,
        refundedAmount: payment.refundedAmount,
        paymentStatus: payment.paymentStatus,
        invoiceStatus: payment.invoiceStatus,
        verificationStatus: payment.verificationStatus,
        refundStatus: payment.refundStatus,
        displayStatus: this.decorate(payment).displayStatus,
      })),
    }
  }
}
