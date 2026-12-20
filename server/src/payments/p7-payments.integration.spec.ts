import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import request from 'supertest'

/**
 * P7 PayPal Personal Invoice 人工收款真实数据库集成测试。
 * 默认跳过；使用本地 _test 库，全部数据为运行时生成的模拟数据。
 * 不访问 PayPal、不创建真实 Invoice、不伪造真实交易。
 */
const integrationEnabled =
  process.env.RUN_DB_INTEGRATION_TESTS === '1' && Boolean(process.env.DATABASE_URL_TEST)
const describeIntegration = integrationEnabled ? describe : describe.skip

function assertLocalTestDatabase(urlString: string): void {
  const url = new URL(urlString)
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  if (!['localhost', '127.0.0.1', '::1'].includes(hostname)) throw new Error('仅允许本机测试库')
  if (process.env.NODE_ENV === 'production') throw new Error('禁止生产环境运行集成测试')
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ''))
  if (!dbName.endsWith('_test')) throw new Error('数据库名必须以 _test 结尾')
}

describeIntegration('P7 PayPal Personal Invoice (real PostgreSQL)', () => {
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
    process.env.JWT_ACCESS_SECRET = 'p7-integration-access-secret-not-for-production'
    process.env.JWT_REFRESH_SECRET = 'p7-integration-refresh-secret-not-for-production'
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
        email: `p7-${role.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`,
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
  const publicGet = (path: string) => request(app.getHttpServer()).get(path)
  const publicPost = (path: string) => request(app.getHttpServer()).post(path)

  async function createProduct(opts: { price: number; stock: number; environment?: 'LIVE' | 'TEST' }) {
    const suffix = randomUUID().slice(0, 8)
    const category = await prisma.category.create({ data: { name: `P7 ${suffix}`, slug: `p7-${suffix}` } })
    const product = await prisma.product.create({
      data: {
        name: `P7 Pearl ${suffix}`,
        slug: `p7-pearl-${suffix}`,
        sku: `P7-${suffix}`,
        categoryId: category.id,
        status: 'ACTIVE',
        prices: { create: { currency: 'USD', amount: opts.price } },
      },
    })
    await prisma.inventory.create({ data: { productId: product.id, availableQuantity: opts.stock } })
    return product
  }

  async function placeOrder(opts: {
    price?: number
    stock?: number
    quantity?: number
    email?: string
    environment?: 'LIVE' | 'TEST'
    totalAmountOverride?: number
  } = {}) {
    const product = await createProduct({ price: opts.price ?? 36600, stock: opts.stock ?? 5 })
    const email = opts.email ?? `buyer-${randomUUID().slice(0, 8)}@example.com`
    const payload: Record<string, unknown> = {
      currency: 'USD',
      email,
      fullName: 'P7 Buyer',
      phone: '+10000000000',
      shippingAddress: {
        countryCode: 'CA', province: 'ON', city: 'Toronto', postalCode: 'M5H2N2', addressLine1: '1 Queen St',
      },
      items: [{ productId: product.id, quantity: opts.quantity ?? 1 }],
    }
    if (opts.totalAmountOverride !== undefined) payload.totalAmount = opts.totalAmountOverride
    const res = await publicPost('/api/orders').send(payload).expect(201)
    if (opts.environment === 'TEST') {
      await prisma.order.update({ where: { id: res.body.id }, data: { environment: 'TEST' } })
    }
    return { order: res.body, product, email }
  }

  async function attachAndSend(orderId: string, txSuffix = randomUUID().slice(0, 8)) {
    const invoiceNumber = `INV-P7-${txSuffix}`
    const attach = await authPost(`/api/admin/payments/order/${orderId}/invoice`)
      .send({
        invoiceNumber,
        invoiceUrl: `https://www.paypal.com/invoice/payerView/details/${invoiceNumber}`,
        invoiceCurrency: 'USD',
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

  it('1. creates an order with server-recalculated amount', async () => {
    const { order } = await placeOrder({ price: 12345, totalAmountOverride: 1 })
    expect(order.totalAmount).toBe(12345)
  })

  it('2. generates a pending-payment order', async () => {
    const { order } = await placeOrder()
    expect(order.paymentStatus).toBe('PENDING')
    expect(order.fulfillmentStatus).toBe('UNFULFILLED')
  })

  it('3. records the payment deadline without auto-cancelling', async () => {
    const { order } = await placeOrder()
    const stored = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(stored.paymentDueAt).toBeTruthy()
    expect(stored.fulfillmentStatus).toBe('UNFULFILLED')
  })

  it('4. links a PayPal invoice and keeps the link private until SENT', async () => {
    const { order, email } = await placeOrder()
    const invoiceNumber = `INV-${randomUUID().slice(0, 8)}`
    const attached = await authPost(`/api/admin/payments/order/${order.id}/invoice`)
      .send({
        invoiceNumber,
        invoiceUrl: `https://www.paypal.com/invoice/payerView/details/${invoiceNumber}`,
        invoiceCurrency: 'USD',
      })
      .expect(201)
    expect(attached.body.invoiceStatus).toBe('CREATED')
    expect(attached.body.displayStatus).toBe('INVOICE_CREATED')
    const lookup = await publicPost('/api/orders/lookup').send({ orderNumber: order.orderNumber, email })
    expect(lookup.body.invoice.invoiceUrl).toBeNull()
    expect(lookup.body.status).toBe('INVOICE_CREATED')
  })

  it('5. exposes the invoice link to the customer only after the admin marks SENT', async () => {
    const { order, email } = await placeOrder()
    const payment = await attachAndSend(order.id)
    const lookup = await publicPost('/api/orders/lookup').send({ orderNumber: order.orderNumber, email })
    expect(lookup.body.status).toBe('INVOICE_SENT')
    expect(lookup.body.invoice.invoiceUrl).toContain('paypal.com/invoice')
    const refreshed = await request(app.getHttpServer())
      .get(`/api/admin/payments/${payment.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200)
    expect(refreshed.body.invoiceSentAt).toBeTruthy()
  })

  it('6. requires admin verification before confirming receipt', async () => {
    const { order } = await placeOrder()
    const invoiceNumber = `INV-${randomUUID().slice(0, 8)}`
    const attached = await authPost(`/api/admin/payments/order/${order.id}/invoice`)
      .send({
        invoiceNumber,
        invoiceUrl: `https://www.paypal.com/invoice/payerView/details/${invoiceNumber}`,
        invoiceCurrency: 'USD',
      })
      .expect(201)
    await authPost(`/api/admin/payments/${attached.body.id}/confirm`).send(confirmBody()).expect(409)
    const stored = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(stored.paymentStatus).toBe('PENDING')
  })

  it('7. confirms real receipt after the invoice is sent', async () => {
    const { order } = await placeOrder()
    const payment = await attachAndSend(order.id)
    const confirmed = await authPost(`/api/admin/payments/${payment.id}/confirm`)
      .send(confirmBody())
      .expect(201)
    expect(confirmed.body.displayStatus).toBe('PAID')
    const stored = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(stored.paymentStatus).toBe('PAID')
  })

  it('8. blocks repeated payment confirmation', async () => {
    const { order } = await placeOrder()
    const payment = await attachAndSend(order.id)
    await authPost(`/api/admin/payments/${payment.id}/confirm`).send(confirmBody()).expect(201)
    const again = await authPost(`/api/admin/payments/${payment.id}/confirm`).send(confirmBody()).expect(409)
    expect(again.body.message).toMatch(/already/i)
  })

  it('9. blocks reusing a PayPal transaction id on another order', async () => {
    const first = await placeOrder()
    const paymentA = await attachAndSend(first.order.id)
    const txn = `TXN${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`
    await authPost(`/api/admin/payments/${paymentA.id}/confirm`).send(confirmBody({ paypalTransactionId: txn })).expect(201)

    const second = await placeOrder()
    const paymentB = await attachAndSend(second.order.id)
    const res = await authPost(`/api/admin/payments/${paymentB.id}/confirm`)
      .send(confirmBody({ paypalTransactionId: txn }))
      .expect(409)
    expect(res.body.message).toMatch(/transaction/i)
  })

  it('10. blocks amount mismatch and records mismatch state', async () => {
    const { order } = await placeOrder()
    const payment = await attachAndSend(order.id)
    await authPost(`/api/admin/payments/${payment.id}/confirm`)
      .send(confirmBody({ receivedAmount: 100 }))
      .expect(409)
    const stored = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })
    expect(stored.verificationStatus).toBe('MISMATCH')
    expect(stored.paymentStatus).toBe('PENDING')
  })

  it('11. blocks currency mismatch', async () => {
    const { order } = await placeOrder()
    const payment = await attachAndSend(order.id)
    await authPost(`/api/admin/payments/${payment.id}/confirm`)
      .send(confirmBody({ receivedCurrency: 'EUR' }))
      .expect(409)
    const stored = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })
    expect(stored.verificationStatus).toBe('MISMATCH')
  })

  it('12. blocks STAFF from confirming payment', async () => {
    const { order } = await placeOrder()
    const payment = await attachAndSend(order.id)
    await request(app.getHttpServer())
      .post(`/api/admin/payments/${payment.id}/confirm`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send(confirmBody())
      .expect(403)
  })

  it('13. blocks unauthenticated payment confirmation', async () => {
    const { order } = await placeOrder()
    const payment = await attachAndSend(order.id)
    await publicPost(`/api/admin/payments/${payment.id}/confirm`).send(confirmBody()).expect(401)
  })

  it('14. cancels an unpaid order and restores inventory exactly once', async () => {
    const { order, product } = await placeOrder({ stock: 7 })
    await authPatch(`/api/admin/orders/${order.id}/fulfillment`).send({ fulfillmentStatus: 'CANCELLED' }).expect(200)
    const inventory = await prisma.inventory.findUniqueOrThrow({ where: { productId: product.id } })
    expect(inventory.availableQuantity).toBe(7)
    await authPatch(`/api/admin/orders/${order.id}/fulfillment`).send({ fulfillmentStatus: 'CANCELLED' }).expect(200)
    const afterRepeat = await prisma.inventory.findUniqueOrThrow({ where: { productId: product.id } })
    expect(afterRepeat.availableQuantity).toBe(7)
  })

  it('15. releases stock for expired unpaid orders without auto-marking payment', async () => {
    const { order, product } = await placeOrder({ stock: 9 })
    await prisma.order.update({
      where: { id: order.id },
      data: { paymentDueAt: new Date(Date.now() - 60_000) },
    })
    const res = await authPost('/api/admin/payments/expire-unpaid').send({}).expect(201)
    expect(res.body.released).toBe(1)
    const stored = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(stored.fulfillmentStatus).toBe('CANCELLED')
    expect(stored.paymentStatus).toBe('PENDING')
    const inventory = await prisma.inventory.findUniqueOrThrow({ where: { productId: product.id } })
    expect(inventory.availableQuantity).toBe(9)
  })

  it('16. records a real refund and changes order to REFUNDED', async () => {
    const { order } = await placeOrder()
    const payment = await attachAndSend(order.id)
    await authPost(`/api/admin/payments/${payment.id}/confirm`).send(confirmBody()).expect(201)
    const res = await authPost(`/api/admin/payments/${payment.id}/refund`)
      .send({
        refundStatus: 'COMPLETED',
        refundedAmount: 36600,
        refundTransactionId: `RFND${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
        refundedAt: new Date().toISOString(),
        verifiedInPayPal: true,
      })
      .expect(201)
    expect(res.body.displayStatus).toBe('REFUNDED')
    const stored = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(stored.paymentStatus).toBe('REFUNDED')
  })

  it('17. finance summary excludes TEST invoices', async () => {
    const live = await placeOrder()
    await attachAndSend(live.order.id)
    const test = await placeOrder({ environment: 'TEST' })
    await attachAndSend(test.order.id)

    const res = await request(app.getHttpServer())
      .get('/api/admin/payments/finance')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200)
    expect(res.body.byCurrency).toHaveLength(1)
    expect(res.body.byCurrency[0].invoices).toBe(1)
    expect(res.body.byCurrency[0].invoiceTotal).toBe(36600)
    expect(res.body.reconciliation).toHaveLength(1)
  })

  it('18. writes audit log for payment confirmation', async () => {
    const { order } = await placeOrder()
    const payment = await attachAndSend(order.id)
    await authPost(`/api/admin/payments/${payment.id}/confirm`).send(confirmBody()).expect(201)
    const logs = await prisma.adminAuditLog.findMany({ where: { action: 'PAYMENT_CONFIRMED' } })
    expect(logs).toHaveLength(1)
    const events = await prisma.paymentEvent.findMany({ where: { paymentId: payment.id } })
    expect(events.map((event) => event.action)).toContain('PAYMENT_CONFIRMED')
  })

  it('19. rejects PayPal webhook calls instead of treating them as payment', async () => {
    await publicPost('/api/payments/webhook').send({ event: 'PAYMENT.CAPTURE.COMPLETED' }).expect(501)
  })

  it('20. rejects invoice links outside PayPal and missing admin attestation', async () => {
    const { order } = await placeOrder()
    await authPost(`/api/admin/payments/order/${order.id}/invoice`)
      .send({
        invoiceNumber: `INV-${randomUUID().slice(0, 8)}`,
        invoiceUrl: 'https://example.com/invoice/1',
        invoiceCurrency: 'USD',
      })
      .expect(400)
    const payment = await attachAndSend(order.id)
    await authPost(`/api/admin/payments/${payment.id}/confirm`)
      .send(confirmBody({ verifiedInPayPal: false }))
      .expect(400)
  })
})
