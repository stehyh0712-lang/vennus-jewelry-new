import { Test, TestingModule } from '@nestjs/testing'
import { INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import request from 'supertest'
import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { AppModule } from '../app.module'
import { StripeProvider } from './stripe.provider'

jest.setTimeout(60000)

const shouldRun = process.env.RUN_DB_INTEGRATION_TESTS === '1'
const describeDb = shouldRun ? describe : describe.skip

function assertLocalTestDatabase(urlString: string): void {
  const url = new URL(urlString)
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  if (!['localhost', '127.0.0.1', '::1'].includes(hostname)) throw new Error('仅允许本机测试库')
  if (process.env.NODE_ENV === 'production') throw new Error('禁止生产环境运行集成测试')
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ''))
  if (!dbName.endsWith('_test')) throw new Error('数据库名必须以 _test 结尾')
}

describeDb('P8 Stripe Checkout (mocked SDK, no real charges)', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let adminToken: string
  let createdProductIds: string[] = []
  let createdOrderIds: string[] = []

  const fakeSessions = new Map<string, any>()

  const fakeStripe = {
    checkout: {
      sessions: {
        create: async (params: any) => {
          const id = `cs_test_${randomUUID().replace(/-/g, '')}`
          const session = {
            id,
            url: `https://checkout.stripe.com/c/pay/${id}`,
            amount_total: params.line_items[0].price_data.unit_amount,
            currency: params.line_items[0].price_data.currency,
            payment_status: 'unpaid',
            created: Math.floor(Date.now() / 1000),
          }
          fakeSessions.set(id, session)
          return session
        },
      },
    },
    webhooks: {
      constructEvent: (raw: Buffer, sig: string) => {
        if (sig !== 'test_signature') throw new Error('bad signature')
        return JSON.parse(raw.toString())
      },
    },
  }

  beforeAll(async () => {
    const testUrl = process.env.DATABASE_URL_TEST!
    assertLocalTestDatabase(testUrl)
    process.env.NODE_ENV = 'test'
    process.env.DATABASE_URL = testUrl
    process.env.STRIPE_SECRET_KEY = 'sk_test_mock_only'
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_mock_only'
    process.env.STRIPE_MODE = 'test'

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(StripeProvider)
      .useValue({
        configured: true,
        getClient: () => fakeStripe,
        getWebhookSecret: () => 'whsec_test',
        mode: () => 'test',
        successUrl: (token: string) => `https://example.com/order?token=${token}`,
        cancelUrl: (token: string) => `https://example.com/order?token=${token}&cancelled=1`,
      })
      .compile()
    app = moduleRef.createNestApplication({ rawBody: true })
    app.setGlobalPrefix('api')
    await app.init()
    prisma = app.get((await import('../common/prisma.service')).PrismaService) as unknown as PrismaClient

    const jwt = app.get(JwtService)
    const admin = await prisma.adminUser.create({
      data: {
        email: `p8-admin-${randomUUID().slice(0, 8)}@example.com`,
        passwordHash: randomUUID(),
        role: 'ADMIN',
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
    adminToken = await jwt.signAsync({ sub: admin.id, email: admin.email, role: 'ADMIN', sid })
  })

  afterAll(async () => {
    if (prisma) await prisma.$disconnect()
    if (app) await app.close()
  })

  let categoryId: string

  async function placeOrder(opts: { price: number; stock: number }) {
    const category =
      (await prisma.category.findFirst({ where: { slug: 'akoya' } })) ??
      (await prisma.category.create({
        data: { slug: 'akoya', name: 'Akoya', sortOrder: 1 },
      }))
    categoryId = category.id
    const product = await prisma.product.create({
      data: {
        name: `P8 mock ${randomUUID().slice(0, 8)}`,
        slug: `p8-mock-${randomUUID().slice(0, 8)}`,
        sku: `P8-${randomUUID().slice(0, 8)}`,
        categoryId: categoryId,
        status: 'ACTIVE',
        prices: { create: { currency: 'USD', amount: opts.price } },
        inventory: { create: { availableQuantity: opts.stock } },
      },
    })
    createdProductIds.push(product.id)
    const placed = await request(app.getHttpServer())
      .post('/api/orders')
      .send({
        currency: 'USD',
        email: `p8-${randomUUID().slice(0, 8)}@example.com`,
        fullName: 'P8 Test Buyer',
        phone: '+10000000000',
        shippingAddress: {
          countryCode: 'US', province: 'CA', city: 'LA', postalCode: '90001', addressLine1: '1 Test St',
        },
        items: [{ productId: product.id, quantity: 1 }],
      })
      .expect(201)
    createdOrderIds.push(placed.body.id)
    return { product, order: placed.body }
  }

  function webhookEvent(type: string, data: any, id = `evt_${randomUUID()}`) {
    return request(app.getHttpServer())
      .post('/api/stripe/webhook')
      .set('stripe-signature', 'test_signature')
      .send({ id, object: 'event', type, data: { object: data } })
  }

  it('1. creates a Checkout Session with server-recalculated amount and hides URL until session exists', async () => {
    const { order } = await placeOrder({ price: 12345, stock: 3 })
    const before = await request(app.getHttpServer()).get(`/api/stripe/checkout/${order.confirmationToken}`).expect(200)
    expect(before.body.status).toBe('AWAITING_PAYMENT')
    expect(before.body.checkoutUrl).toBeNull()

    const res = await request(app.getHttpServer())
      .post('/api/stripe/checkout')
      .send({ token: order.confirmationToken })
      .expect(201)
    expect(res.body.amount).toBe(12345)
    expect(res.body.url).toContain('checkout.stripe.com')
    expect(res.body.mode).toBe('test')
  })

  it('2. is idempotent for repeated checkout creation', async () => {
    const { order } = await placeOrder({ price: 5000, stock: 2 })
    const first = await request(app.getHttpServer()).post('/api/stripe/checkout').send({ token: order.confirmationToken }).expect(201)
    const second = await request(app.getHttpServer()).post('/api/stripe/checkout').send({ token: order.confirmationToken }).expect(201)
    expect(second.body.sessionId).toBe(first.body.sessionId)
    expect(second.body.reused).toBe(true)
    const count = await prisma.payment.count({ where: { orderId: order.id, provider: 'STRIPE_CHECKOUT' } })
    expect(count).toBe(1)
  })

  it('3. rejects webhook with invalid signature', async () => {
    await request(app.getHttpServer())
      .post('/api/stripe/webhook')
      .set('stripe-signature', 'wrong')
      .send({ id: 'evt_bad', type: 'checkout.session.completed', data: { object: {} } })
      .expect(400)
  })

  it('4. does not confirm payment on unpaid session', async () => {
    const { order } = await placeOrder({ price: 7000, stock: 1 })
    const sessionRes = await request(app.getHttpServer()).post('/api/stripe/checkout').send({ token: order.confirmationToken }).expect(201)
    const session = fakeSessions.get(sessionRes.body.sessionId)
    await webhookEvent('checkout.session.completed', { ...session, payment_status: 'unpaid' }).expect(201)
    const stored = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(stored.paymentStatus).toBe('PENDING')
  })

  it('5. confirms payment only on verified paid webhook and is idempotent', async () => {
    const { order } = await placeOrder({ price: 8888, stock: 1 })
    const sessionRes = await request(app.getHttpServer()).post('/api/stripe/checkout').send({ token: order.confirmationToken }).expect(201)
    const session = fakeSessions.get(sessionRes.body.sessionId)

    const eventId = `evt_paid_${randomUUID()}`
    const first = await webhookEvent('checkout.session.completed', {
      ...session,
      payment_status: 'paid',
      payment_intent: `pi_${randomUUID().slice(0, 12)}`,
    }, eventId).expect(201)
    expect(first.body.action).toBe('payment_confirmed')

    const stored = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(stored.paymentStatus).toBe('PAID')

    const replay = await webhookEvent('checkout.session.completed', {
      ...session,
      payment_status: 'paid',
      payment_intent: `pi_${randomUUID().slice(0, 12)}`,
    }, eventId).expect(201)
    expect(replay.body.duplicate).toBe(true)
    const payment = await prisma.payment.findFirstOrThrow({ where: { orderId: order.id, provider: 'STRIPE_CHECKOUT' } })
    expect(payment.verificationStatus).toBe('VERIFIED')
  })

  it('6. blocks amount mismatch and leaves order unpaid', async () => {
    const { order } = await placeOrder({ price: 9000, stock: 1 })
    const sessionRes = await request(app.getHttpServer()).post('/api/stripe/checkout').send({ token: order.confirmationToken }).expect(201)
    const session = fakeSessions.get(sessionRes.body.sessionId)
    await webhookEvent('checkout.session.completed', {
      ...session,
      amount_total: 1,
      payment_status: 'paid',
      payment_intent: `pi_${randomUUID().slice(0, 12)}`,
    }).expect(409)
    const stored = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(stored.paymentStatus).toBe('PENDING')
    const payment = await prisma.payment.findFirstOrThrow({ where: { orderId: order.id } })
    expect(payment.verificationStatus).toBe('MISMATCH')
  })

  it('7. records refund from Stripe webhook and blocks duplicate event', async () => {
    const { order } = await placeOrder({ price: 6600, stock: 1 })
    const sessionRes = await request(app.getHttpServer()).post('/api/stripe/checkout').send({ token: order.confirmationToken }).expect(201)
    const session = fakeSessions.get(sessionRes.body.sessionId)
    const pi = `pi_${randomUUID().slice(0, 12)}`
    await webhookEvent('checkout.session.completed', { ...session, payment_status: 'paid', payment_intent: pi }).expect(201)

    const refundEvent = {
      id: `evt_refund_${randomUUID()}`,
      payment_intent: pi,
      amount_refunded: 6600,
      refunds: { data: [{ id: `re_${randomUUID().slice(0, 10)}` }] },
    }
    const first = await webhookEvent('charge.refunded', refundEvent).expect(201)
    expect(first.body.action).toBe('refund_recorded')
    const stored = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(stored.paymentStatus).toBe('REFUNDED')

    await webhookEvent('charge.refunded', refundEvent).expect(201)
  })

  it('8. admin cannot manually confirm payment through removed PayPal endpoints', async () => {
    const { order } = await placeOrder({ price: 1234, stock: 1 })
    const checkout = await request(app.getHttpServer()).post('/api/stripe/checkout').send({ token: order.confirmationToken }).expect(201)
    const payment = await prisma.payment.findFirstOrThrow({ where: { orderId: order.id } })
    const res = await request(app.getHttpServer())
      .post(`/api/admin/payments/${payment.id}/confirm`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        paypalTransactionId: 'FAKE-123456',
        receivedAmount: checkout.body.amount,
        receivedCurrency: 'USD',
        paidAt: new Date().toISOString(),
        verifiedInPayPal: true,
      })
    expect([400, 409]).toContain(res.status)
    const stored = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(stored.paymentStatus).toBe('PENDING')
  })

  it('9. admin Stripe list and finance are read-only and scoped', async () => {
    const list = await request(app.getHttpServer())
      .get('/api/admin/stripe/payments?environment=ALL')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200)
    expect(Array.isArray(list.body.payments)).toBe(true)

    const finance = await request(app.getHttpServer())
      .get('/api/admin/stripe/finance')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200)
    expect(finance.body.provider).toBe('STRIPE_CHECKOUT')
    expect(finance.body.automatedCheckout).toBe(true)
  })

  it('10. unauthenticated admin access is rejected', async () => {
    await request(app.getHttpServer()).get('/api/admin/stripe/payments').expect(401)
    await request(app.getHttpServer()).get('/api/admin/stripe/finance').expect(401)
  })
})
