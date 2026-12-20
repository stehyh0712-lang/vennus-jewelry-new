import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import request from 'supertest'

/**
 * P7 最终业务验收测试。
 * 只使用本地 _test 数据库与随机生成的模拟数据；
 * 不访问 PayPal、不使用真实客户资料、不产生真实扣款或退款。
 */
const integrationEnabled =
  process.env.RUN_DB_INTEGRATION_TESTS === '1' && Boolean(process.env.DATABASE_URL_TEST)
const describeIntegration = integrationEnabled ? describe : describe.skip

function assertLocalTestDatabase(urlString: string): void {
  const url = new URL(urlString)
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  if (!['localhost', '127.0.0.1', '::1'].includes(hostname)) throw new Error('仅允许本机测试库')
  if (process.env.NODE_ENV === 'production') throw new Error('禁止生产环境运行验收测试')
  if (!decodeURIComponent(url.pathname.replace(/^\//, '')).endsWith('_test')) {
    throw new Error('数据库名必须以 _test 结尾')
  }
}

describeIntegration('P7 final business acceptance (real local PostgreSQL)', () => {
  let app: INestApplication
  let prisma: import('../common/prisma.service').PrismaService
  let adminToken: string
  let staffToken: string

  beforeAll(async () => {
    const testUrl = process.env.DATABASE_URL_TEST!
    assertLocalTestDatabase(testUrl)
    process.env.NODE_ENV = 'test'
    process.env.DATABASE_URL = testUrl
    process.env.API_PREFIX = 'api'
    process.env.JWT_ACCESS_SECRET = 'p7-acceptance-access-secret-not-for-production'
    process.env.JWT_REFRESH_SECRET = 'p7-acceptance-refresh-secret-not-for-production'
    process.env.UNPAID_ORDER_TTL_HOURS = '48'

    const [{ Test }, { AppModule }, { PrismaService }] = await Promise.all([
      import('@nestjs/testing'),
      import('../app.module'),
      import('../common/prisma.service'),
    ])
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('api')
    await app.init()
    prisma = app.get(PrismaService)
    if (!prisma.isConnected) throw new Error('Prisma 未连接测试库')
    adminToken = await mintToken('ADMIN')
    staffToken = await mintToken('STAFF')
  })

  afterEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "PaymentWebhookEvent", "PaymentEvent", "Payment", "StockMovement", "OrderStatusEvent", "OrderItem", "Order", "CustomerAddress", "Customer", "InventoryAdjustment", "AdminSession", "AdminAuditLog", "LoginAttempt", "Inventory", "ProductPrice", "ProductImage", "Product", "Category", "AdminUser" RESTART IDENTITY CASCADE',
    )
    adminToken = await mintToken('ADMIN')
    staffToken = await mintToken('STAFF')
  })

  afterAll(async () => {
    await app?.close()
  })

  async function mintToken(role: 'ADMIN' | 'STAFF') {
    const jwt = app.get(JwtService)
    const admin = await prisma.adminUser.create({
      data: {
        email: `p7-accept-${role.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`,
        passwordHash: randomUUID(),
        role,
        isActive: true,
      },
    })
    const sid = randomUUID()
    await prisma.adminSession.create({
      data: {
        adminId: admin.id,
        jti: sid,
        refreshTokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    })
    return jwt.signAsync({ sub: admin.id, email: admin.email, role, sid })
  }

  const authPost = (path: string) =>
    request(app.getHttpServer()).post(path).set('Authorization', `Bearer ${adminToken}`)
  const authPatch = (path: string) =>
    request(app.getHttpServer()).patch(path).set('Authorization', `Bearer ${adminToken}`)
  const publicPost = (path: string) => request(app.getHttpServer()).post(path)

  async function createProduct(price = 36600, stock = 5) {
    const suffix = randomUUID().slice(0, 8)
    const category = await prisma.category.create({
      data: { name: `Accept ${suffix}`, slug: `accept-${suffix}` },
    })
    const product = await prisma.product.create({
      data: {
        name: `Acceptance Pearl ${suffix}`,
        slug: `acceptance-pearl-${suffix}`,
        sku: `ACC-${suffix}`,
        categoryId: category.id,
        status: 'ACTIVE',
        prices: {
          create: [
            { currency: 'USD', amount: price },
            { currency: 'CAD', amount: price + 100 },
          ],
        },
      },
    })
    await prisma.inventory.create({ data: { productId: product.id, availableQuantity: stock } })
    return product
  }

  async function placeOrder(opts: {
    price?: number
    stock?: number
    quantity?: number
    email?: string
    totalAmountOverride?: number
  } = {}) {
    const product = await createProduct(opts.price ?? 36600, opts.stock ?? 5)
    const email = opts.email ?? `p7.accept.${randomUUID().slice(0, 8)}@example.com`
    const payload: Record<string, unknown> = {
      currency: 'USD',
      email,
      fullName: 'Acceptance Buyer',
      phone: '+10000000000',
      shippingAddress: {
        countryCode: 'CA', province: 'ON', city: 'Toronto', postalCode: 'M5H2N2', addressLine1: '1 Queen St',
      },
      items: [{ productId: product.id, quantity: opts.quantity ?? 1 }],
    }
    if (opts.totalAmountOverride !== undefined) payload.totalAmount = opts.totalAmountOverride
    const res = await publicPost('/api/orders').send(payload).expect(201)
    return { order: res.body, product, email, payload }
  }

  async function attachAndSend(orderId: string, opts: { invoiceCurrency?: string; convertedAmount?: number; exchangeRate?: string; url?: string } = {}) {
    const invoiceNumber = `INV-ACC-${randomUUID().slice(0, 8)}`
    const invoiceCurrency = opts.invoiceCurrency ?? 'USD'
    const attach = await authPost(`/api/admin/payments/order/${orderId}/invoice`)
      .send({
        invoiceNumber,
        invoiceUrl: opts.url ?? `https://www.paypal.com/invoice/payerView/details/${invoiceNumber}`,
        invoiceCurrency,
        ...(invoiceCurrency !== 'USD'
          ? { exchangeRate: opts.exchangeRate ?? '1.36000000', convertedAmount: opts.convertedAmount ?? 50000 }
          : {}),
      })
      .expect(201)
    await authPatch(`/api/admin/payments/${attach.body.id}/invoice`).send({ invoiceStatus: 'SENT' }).expect(200)
    return attach.body
  }

  function confirmBody(overrides: Record<string, unknown> = {}) {
    return {
      paypalTransactionId: `TXN${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
      receivedAmount: 36600,
      receivedCurrency: 'USD',
      paidAt: new Date().toISOString(),
      verifiedInPayPal: true,
      ...overrides,
    }
  }

  it('A1. creates a test order from simulated checkout data and recomputes amount server-side', async () => {
    const { order, product, email } = await placeOrder({ price: 12345, totalAmountOverride: 1 })
    const stored = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { customer: true, items: true },
    })
    expect(stored.totalAmount).toBe(12345)
    expect(stored.subtotal).toBe(12345)
    expect(stored.currency).toBe('USD')
    expect(stored.paymentStatus).toBe('PENDING')
    expect(stored.fulfillmentStatus).toBe('UNFULFILLED')
    expect(stored.confirmationToken).toBeTruthy()
    expect(stored.customer!.email).toBe(email)
    expect(stored.shippingEmail).toBe(email)
    expect(stored.shippingFirstName).toBe('Acceptance')
    expect(stored.shippingLastName).toBe('Buyer')
    expect(stored.shippingCity).toBe('Toronto')
    expect(stored.items[0].unitPrice).toBe(12345)
    expect(orderNumberShape(order.orderNumber)).toBe(true)
    const inventory = await prisma.inventory.findUniqueOrThrow({ where: { productId: product.id } })
    expect(inventory.availableQuantity).toBe(4)
  })

  it('A2. rejects reuse of the same invoice URL or invoice number on another order', async () => {
    const first = await placeOrder()
    const invoiceNumber = `INV-SHARED-${randomUUID().slice(0, 6)}`
    const url = `https://www.paypal.com/invoice/payerView/details/${invoiceNumber}`
    await authPost(`/api/admin/payments/order/${first.order.id}/invoice`)
      .send({ invoiceNumber, invoiceUrl: url, invoiceCurrency: 'USD' })
      .expect(201)

    const second = await placeOrder()
    await authPost(`/api/admin/payments/order/${second.order.id}/invoice`)
      .send({
        invoiceNumber: `INV-OTHER-${randomUUID().slice(0, 6)}`,
        invoiceUrl: url,
        invoiceCurrency: 'USD',
      })
      .expect(409)
    await authPost(`/api/admin/payments/order/${second.order.id}/invoice`)
      .send({ invoiceNumber, invoiceUrl: `https://www.paypal.com/invoice/payerView/details/other`, invoiceCurrency: 'USD' })
      .expect(409)
    const count = await prisma.payment.count()
    expect(count).toBe(1)
  })

  it('A3. hides invoice link until SENT and again after cancellation or mismatch', async () => {
    const first = await placeOrder()
    const invoiceNumber = `INV-${randomUUID().slice(0, 8)}`
    const url = `https://www.paypal.com/invoice/payerView/details/${invoiceNumber}`
    const attached = await authPost(`/api/admin/payments/order/${first.order.id}/invoice`)
      .send({ invoiceNumber, invoiceUrl: url, invoiceCurrency: 'USD' })
      .expect(201)

    let lookup = await publicPost('/api/orders/lookup').send({ orderNumber: first.order.orderNumber, email: first.email })
    expect(lookup.body.status).toBe('INVOICE_CREATED')
    expect(lookup.body.invoice.invoiceUrl).toBeNull()

    await authPatch(`/api/admin/payments/${attached.body.id}/invoice`).send({ invoiceStatus: 'SENT' }).expect(200)
    lookup = await publicPost('/api/orders/lookup').send({ orderNumber: first.order.orderNumber, email: first.email })
    expect(lookup.body.status).toBe('INVOICE_SENT')
    expect(lookup.body.invoice.invoiceUrl).toBe(url)
    expect(lookup.body.confirmationToken).toBeUndefined()

    const second = await placeOrder()
    const secondPayment = await attachAndSend(second.order.id)
    await authPatch(`/api/admin/payments/${secondPayment.id}/mismatch`).send({ reason: 'amount disputed by buyer' }).expect(200)
    lookup = await publicPost('/api/orders/lookup').send({ orderNumber: second.order.orderNumber, email: second.email })
    expect(lookup.body.status).toBe('PAYMENT_MISMATCH')
    expect(lookup.body.invoice.invoiceUrl).toBeNull()

    const third = await placeOrder()
    const thirdPayment = await attachAndSend(third.order.id)
    await authPatch(`/api/admin/orders/${third.order.id}/fulfillment`).send({ fulfillmentStatus: 'CANCELLED' }).expect(200)
    lookup = await publicPost('/api/orders/lookup').send({ orderNumber: third.order.orderNumber, email: third.email })
    expect(lookup.body.status).toBe('CANCELLED')
    expect(lookup.body.invoice.invoiceUrl).toBeNull()
    const storedThird = await prisma.payment.findUniqueOrThrow({ where: { id: thirdPayment.id } })
    expect(storedThird.invoiceStatus).toBe('SENT')
  })

  it('A4. blocks confirming a cancelled order and never double-decrements stock after payment', async () => {
    const { order, product } = await placeOrder({ price: 36600, stock: 8 })
    const payment = await attachAndSend(order.id)
    const before = await prisma.inventory.findUniqueOrThrow({ where: { productId: product.id } })
    expect(before.availableQuantity).toBe(7)

    const cancelled = await placeOrder({ price: 36600, stock: 8 })
    const cancelledPayment = await attachAndSend(cancelled.order.id)
    await authPatch(`/api/admin/orders/${cancelled.order.id}/fulfillment`).send({ fulfillmentStatus: 'CANCELLED' }).expect(200)
    await authPost(`/api/admin/payments/${cancelledPayment.id}/confirm`).send(confirmBody()).expect(409)
    const cancelledStored = await prisma.order.findUniqueOrThrow({ where: { id: cancelled.order.id } })
    expect(cancelledStored.paymentStatus).toBe('PENDING')

    await authPost(`/api/admin/payments/${payment.id}/confirm`).send(confirmBody()).expect(201)
    const after = await prisma.inventory.findUniqueOrThrow({ where: { productId: product.id } })
    expect(after.availableQuantity).toBe(7)
    const movements = await prisma.stockMovement.count({ where: { orderId: order.id } })
    expect(movements).toBe(1)
    await authPatch(`/api/admin/orders/${order.id}/fulfillment`).send({ fulfillmentStatus: 'CANCELLED' }).expect(409)
  })

  it('A5. blocks duplicate transaction ids and supports audited correction after a typo', async () => {
    const first = await placeOrder()
    const paymentA = await attachAndSend(first.order.id)
    const txn = `TXN${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`
    await authPost(`/api/admin/payments/${paymentA.id}/confirm`).send(confirmBody({ paypalTransactionId: txn })).expect(201)

    const second = await placeOrder()
    const paymentB = await attachAndSend(second.order.id)
    await authPost(`/api/admin/payments/${paymentB.id}/confirm`)
      .send(confirmBody({ paypalTransactionId: txn }))
      .expect(409)

    const correctedTxn = `TXN${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`
    await authPatch(`/api/admin/payments/${paymentA.id}/transaction-id`)
      .send({ paypalTransactionId: correctedTxn, reason: 'typo in copied transaction id', verifiedInPayPal: true })
      .expect(200)
    const stored = await prisma.payment.findUniqueOrThrow({ where: { id: paymentA.id } })
    expect(stored.paypalTransactionId).toBe(correctedTxn)

    const third = await placeOrder()
    const paymentC = await attachAndSend(third.order.id)
    await authPost(`/api/admin/payments/${paymentC.id}/confirm`).send(confirmBody({ paypalTransactionId: txn })).expect(201)

    const events = await prisma.paymentEvent.findMany({ where: { paymentId: paymentA.id, action: 'PAYMENT_TRANSACTION_CORRECTED' } })
    expect(events).toHaveLength(1)
    expect(events[0].metadata).toMatchObject({ previousTransactionId: txn, paypalTransactionId: correctedTxn })
    const audits = await prisma.adminAuditLog.findMany({ where: { action: 'PAYMENT_TRANSACTION_CORRECTED' } })
    expect(audits).toHaveLength(1)
  })

  it('A6. keeps cross-currency books separated by invoice currency', async () => {
    const live = await placeOrder({ price: 36600 })
    await attachAndSend(live.order.id, { invoiceCurrency: 'CAD', convertedAmount: 50000, exchangeRate: '1.36000000' })
    const finance = await authPost('/api/admin/payments/finance').send({})
    const res = await request(app.getHttpServer())
      .get('/api/admin/payments/finance')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200)
    expect(finance.status).toBe(404) // finance 是只读 GET，不提供 POST 写入
    expect(res.body.byCurrency).toHaveLength(1)
    expect(res.body.byCurrency[0].currency).toBe('CAD')
    expect(res.body.byCurrency[0].invoiceTotal).toBe(50000)
    expect(res.body.byCurrency[0].pendingReconciliation).toBe(50000)
    expect(res.body.reconciliation[0].orderCurrency).toBe('USD')
    expect(res.body.reconciliation[0].invoiceCurrency).toBe('CAD')

    await authPost(`/api/admin/payments/${(await prisma.payment.findFirstOrThrow()).id}/confirm`)
      .send(confirmBody({ receivedCurrency: 'CAD', receivedAmount: 50000 }))
      .expect(201)
    const after = await request(app.getHttpServer())
      .get('/api/admin/payments/finance')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200)
    expect(after.body.byCurrency[0].confirmed).toBe(50000)
    expect(after.body.byCurrency[0].currency).toBe('CAD')
  })

  it('A7. distinguishes refund requested, processing and completed states', async () => {
    const { order } = await placeOrder()
    const payment = await attachAndSend(order.id)
    await authPost(`/api/admin/payments/${payment.id}/confirm`).send(confirmBody()).expect(201)

    let res = await authPost(`/api/admin/payments/${payment.id}/refund`)
      .send({ refundStatus: 'REQUESTED', internalNote: 'buyer asked for refund' })
      .expect(201)
    expect(res.body.displayStatus).toBe('REFUND_PENDING')
    res = await authPost(`/api/admin/payments/${payment.id}/refund`)
      .send({ refundStatus: 'PROCESSING', internalNote: 'refund submitted in PayPal' })
      .expect(201)
    expect(res.body.displayStatus).toBe('REFUND_PENDING')
    expect(res.body.refundStatus).toBe('PROCESSING')

    const before = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(before.paymentStatus).toBe('PAID')
    res = await authPost(`/api/admin/payments/${payment.id}/refund`)
      .send({
        refundStatus: 'COMPLETED',
        refundedAmount: 36600,
        refundTransactionId: `RFND${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
        refundedAt: new Date().toISOString(),
        verifiedInPayPal: true,
      })
      .expect(201)
    expect(res.body.displayStatus).toBe('REFUNDED')
    const after = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(after.paymentStatus).toBe('REFUNDED')
    const refundEvents = await prisma.paymentEvent.findMany({ where: { paymentId: payment.id, action: 'PAYMENT_REFUND' } })
    expect(refundEvents).toHaveLength(3)
  })

  it('A8. releases expired unpaid inventory exactly once and keeps payment pending', async () => {
    const { order, product } = await placeOrder({ stock: 9 })
    await attachAndSend(order.id)
    await prisma.order.update({
      where: { id: order.id },
      data: { paymentDueAt: new Date(Date.now() - 60_000) },
    })
    const first = await authPost('/api/admin/payments/expire-unpaid').send({}).expect(201)
    expect(first.body.released).toBe(1)
    const second = await authPost('/api/admin/payments/expire-unpaid').send({}).expect(201)
    expect(second.body.released).toBe(0)
    const stored = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(stored.fulfillmentStatus).toBe('CANCELLED')
    expect(stored.paymentStatus).toBe('PENDING')
    expect(stored.inventoryRestoredAt).toBeTruthy()
    const inventory = await prisma.inventory.findUniqueOrThrow({ where: { productId: product.id } })
    expect(inventory.availableQuantity).toBe(9)
    const restores = await prisma.stockMovement.count({ where: { orderId: order.id, type: 'ORDER_RESTORE' } })
    expect(restores).toBe(1)
  })

  it('A9. blocks unauthorized users and disabled webhook paths', async () => {
    const { order } = await placeOrder()
    const payment = await attachAndSend(order.id)
    await request(app.getHttpServer())
      .post(`/api/admin/payments/${payment.id}/confirm`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send(confirmBody())
      .expect(403)
    await publicPost(`/api/admin/payments/${payment.id}/confirm`).send(confirmBody()).expect(401)
    await request(app.getHttpServer())
      .patch(`/api/admin/payments/${payment.id}/transaction-id`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ paypalTransactionId: 'TXNABCD1234', reason: 'unauthorized correction', verifiedInPayPal: true })
      .expect(403)
    await request(app.getHttpServer())
      .post('/api/admin/payments/expire-unpaid')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({})
      .expect(403)
    await publicPost('/api/payments/webhook').send({ event: 'PAYMENT.CAPTURE.COMPLETED' }).expect(501)
    expect(order.paymentStatus).toBe('PENDING')
  })

  it('A10. keeps every payment state change traceable with actor and metadata', async () => {
    const { order } = await placeOrder()
    const payment = await attachAndSend(order.id)
    await authPatch(`/api/admin/payments/${payment.id}/invoice`).send({ invoiceStatus: 'CANCELLED' }).expect(200)
    await authPatch(`/api/admin/payments/${payment.id}/invoice`).send({ invoiceStatus: 'SENT' }).expect(200)
    await authPost(`/api/admin/payments/${payment.id}/confirm`).send(confirmBody()).expect(201)
    await authPatch(`/api/admin/payments/${payment.id}/note`).send({ internalNote: 'checked in PayPal' }).expect(200)

    const events = await prisma.paymentEvent.findMany({ where: { paymentId: payment.id }, orderBy: { createdAt: 'asc' } })
    expect(events.length).toBeGreaterThanOrEqual(5)
    expect(events.every((event) => Boolean(event.adminEmail) && Boolean(event.action))).toBe(true)
    const actions = events.map((event) => event.action)
    expect(actions).toContain('INVOICE_ATTACHED')
    expect(actions).toContain('INVOICE_STATUS')
    expect(actions).toContain('PAYMENT_CONFIRMED')
    expect(actions).toContain('PAYMENT_NOTE')
    const audits = await prisma.adminAuditLog.findMany({ where: { resourceType: 'Payment', resourceId: payment.id } })
    expect(audits.length).toBeGreaterThanOrEqual(4)
    expect(audits.every((log) => Boolean(log.adminEmail))).toBe(true)
    const stored = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(stored.paymentStatus).toBe('PAID')
  })
})

function orderNumberShape(value: string): boolean {
  return /^VN-[A-Z0-9]+-[A-F0-9]{8}$/.test(value)
}
