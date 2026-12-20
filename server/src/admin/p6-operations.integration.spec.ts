import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import request from 'supertest'

/**
 * P6 最终运营能力真实数据库集成测试（默认跳过，启用方式同其他集成测试）。
 * 覆盖：财务统计口径、SKU 查重、数据质量报告、库存一致性、客户编辑/导出、
 *       订单筛选/备注/CSV、审计日志、登录失败限制。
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

describeIntegration('P6 operations (real PostgreSQL)', () => {
  let app: INestApplication
  let prisma: import('../common/prisma.service').PrismaService
  let token: string

  beforeAll(async () => {
    const testUrl = process.env.DATABASE_URL_TEST!
    assertLocalTestDatabase(testUrl)
    process.env.NODE_ENV = 'test'
    process.env.DATABASE_URL = testUrl
    process.env.API_PREFIX = 'api'
    process.env.JWT_ACCESS_SECRET = 'p6-integration-access-secret-not-for-production'
    process.env.JWT_REFRESH_SECRET = 'p6-integration-refresh-secret-not-for-production'

    const [{ Test }, { AppModule }, { PrismaService }, { JwtService: JS }] = await Promise.all([
      import('@nestjs/testing'),
      import('../app.module'),
      import('../common/prisma.service'),
      import('@nestjs/jwt'),
    ])
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('api')
    await app.init()
    prisma = app.get(PrismaService)
    if (!prisma.isConnected) throw new Error('Prisma 未连接测试库')
    token = await mintAdminToken()
  })

  afterEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "PaymentWebhookEvent", "PaymentEvent", "Payment", "StockMovement", "OrderStatusEvent", "OrderItem", "Order", "CustomerAddress", "Customer", "InventoryAdjustment", "AdminSession", "AdminAuditLog", "LoginAttempt", "Inventory", "ProductPrice", "ProductImage", "Product", "Category", "AdminUser" RESTART IDENTITY CASCADE',
    )
    token = await mintAdminToken()
  })

  afterAll(async () => {
    await app?.close()
  })

  async function mintAdminToken(): Promise<string> {
    const jwt = app.get(JwtService)
    const admin = await prisma.adminUser.create({
      data: {
        email: `p6-ops-${randomUUID().slice(0, 8)}@example.com`,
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
    return jwt.signAsync({ sub: admin.id, email: admin.email, role: 'ADMIN', sid })
  }

  const authGet = (path: string) =>
    request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`)
  const authPatch = (path: string) =>
    request(app.getHttpServer()).patch(path).set('Authorization', `Bearer ${token}`)

  async function createProduct(opts: { price: number; stock: number; sku?: string; active?: boolean }) {
    const suffix = randomUUID().slice(0, 8)
    const category = await prisma.category.create({ data: { name: `Cat ${suffix}`, slug: `cat-${suffix}` } })
    const product = await prisma.product.create({
      data: {
        name: `P6 Product ${suffix}`,
        slug: `p6-${suffix}`,
        sku: opts.sku ?? `SKU-${suffix}`,
        supplierCode: `SUP-${suffix}`,
        categoryId: category.id,
        status: opts.active === false ? 'DRAFT' : 'ACTIVE',
        prices: { create: { currency: 'USD', amount: opts.price } },
      },
    })
    await prisma.inventory.create({ data: { productId: product.id, availableQuantity: opts.stock } })
    return product
  }

  async function createOrder(opts: {
    email?: string
    totalAmount: number
    paymentStatus?: 'PENDING' | 'PAID' | 'REFUNDED'
    fulfillmentStatus?: 'UNFULFILLED' | 'CANCELLED'
    environment?: 'LIVE' | 'TEST'
  }) {
    const suffix = randomUUID().slice(0, 8)
    const customer = await prisma.customer.create({
      data: { email: opts.email ?? `buyer-${suffix}@example.com`, firstName: 'Test', lastName: 'Buyer' },
    })
    return prisma.order.create({
      data: {
        orderNumber: `VN-T-${suffix}`,
        customerId: customer.id,
        currency: 'USD',
        subtotal: opts.totalAmount,
        totalAmount: opts.totalAmount,
        paymentStatus: opts.paymentStatus ?? 'PENDING',
        fulfillmentStatus: opts.fulfillmentStatus ?? 'UNFULFILLED',
        environment: opts.environment ?? 'LIVE',
      },
    })
  }

  it('finance stats exclude TEST orders and never count unpaid as received', async () => {
    await createOrder({ totalAmount: 10000, paymentStatus: 'PENDING', environment: 'LIVE' })
    await createOrder({ totalAmount: 20000, paymentStatus: 'PENDING', environment: 'TEST' })
    const res = await authGet('/api/admin/stats/overview').expect(200)
    expect(res.body.paymentIntegrated).toBe(false)
    expect(res.body.orders.total).toBe(1) // TEST 排除
    expect(res.body.revenue.received).toBe(0) // 未支付不计实收
    expect(res.body.revenue.refunded).toBe(0)
    expect(res.body.revenue.orderSales).toBe(10000)
  })

  it('finance stats count PAID as received and REFUNDED separately', async () => {
    await createOrder({ totalAmount: 30000, paymentStatus: 'PAID' })
    await createOrder({ totalAmount: 5000, paymentStatus: 'REFUNDED' })
    const res = await authGet('/api/admin/stats/overview').expect(200)
    expect(res.body.revenue.received).toBe(30000)
    expect(res.body.revenue.refunded).toBe(5000)
    expect(res.body.orders.paid).toBe(1)
    expect(res.body.orders.refunded).toBe(1)
  })

  it('SKU check detects duplicates and excludes the same product', async () => {
    const product = await createProduct({ price: 1000, stock: 1, sku: 'DUP-SKU' })
    const taken = await authGet('/api/admin/products/check-sku?sku=DUP-SKU').expect(200)
    expect(taken.body.available).toBe(false)
    expect(taken.body.conflicting.id).toBe(product.id)
    const self = await authGet(`/api/admin/products/check-sku?sku=DUP-SKU&excludeId=${product.id}`).expect(200)
    expect(self.body.available).toBe(true)
  })

  it('quality report lists missing fields without fabricating data', async () => {
    const product = await createProduct({ price: 1000, stock: 1 })
    await prisma.product.update({ where: { id: product.id }, data: { description: null } })
    const res = await authGet('/api/admin/products/quality-report').expect(200)
    expect(res.body.total).toBe(1)
    const report = res.body.items[0]
    expect(report.missing).toContain('description')
    expect(report.missing).toContain('material')
    expect(report.missing).toContain('size')
    expect(report.missing).toContain('color')
    expect(res.body.incompleteCount).toBe(1)
  })

  it('inventory consistency check passes for clean ledger and flags broken ledger continuity', async () => {
    const ok = await authGet('/api/admin/inventory/consistency').expect(200)
    expect(ok.body.passed).toBe(true)

    const product = await createProduct({ price: 1000, stock: 5 })
    // 故意写入一条前后数量不连续的流水，验证检查能发现（不修改库存本身）
    await prisma.stockMovement.create({
      data: {
        productId: product.id,
        previousQuantity: 10,
        delta: -1,
        newQuantity: 99, // 10 + (-1) 应为 9，这里故意写错
        type: 'MANUAL_ADJUSTMENT',
        reason: 'test broken continuity',
      },
    })
    const bad = await authGet('/api/admin/inventory/consistency').expect(200)
    expect(bad.body.passed).toBe(false)
    expect(bad.body.brokenContinuityRows).toBeGreaterThanOrEqual(1)
  })

  it('customer stats aggregate LIVE non-cancelled orders and profile edit writes audit', async () => {
    const order = await createOrder({ totalAmount: 10000 })
    const customerId = order.customerId!
    const detail = await authGet(`/api/admin/customers/${customerId}?environment=LIVE`).expect(200)
    expect(detail.body.stats.orderCount).toBe(1)
    expect(detail.body.stats.totalSpent).toBe(10000)
    expect(detail.body.stats.lastPurchaseAt).toBeTruthy()

    await authPatch(`/api/admin/customers/${customerId}`).send({ notes: 'VIP client' }).expect(200)
    const logs = await authGet('/api/admin/audit/logs?action=CUSTOMER_UPDATE').expect(200)
    expect(logs.body.total).toBeGreaterThanOrEqual(1)
  })

  it('order filters, notes and CSV export work together', async () => {
    await createOrder({ totalAmount: 10000, environment: 'LIVE' })
    await createOrder({ totalAmount: 90000, environment: 'LIVE' })
    await createOrder({ totalAmount: 10000, environment: 'TEST' })

    const filtered = await authGet('/api/admin/orders?environment=LIVE&minAmount=500').expect(200)
    expect(filtered.body).toHaveLength(1)
    expect(filtered.body[0].totalAmount).toBe(90000)
    const count = await authGet('/api/admin/orders/count?environment=LIVE&minAmount=500').expect(200)
    expect(count.body.total).toBe(1)

    const orderId = filtered.body[0].id
    await authPatch(`/api/admin/orders/${orderId}/notes`).send({ notes: 'Gift order' }).expect(200)
    const detail = await authGet(`/api/admin/orders/${orderId}`).expect(200)
    expect(detail.body.notes).toBe('Gift order')

    const csv = await authGet('/api/admin/orders/export.csv?environment=LIVE&minAmount=500').expect(200)
    expect(csv.text).toContain('orderNumber')
    expect(csv.text).toContain('VN-T-')
    expect(csv.text).not.toContain('TEST')
  })

  it('login throttle blocks after repeated failures', async () => {
    const ip = '203.0.113.77'
    for (let i = 0; i < 8; i += 1) {
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .set('X-Forwarded-For', ip)
        .set('X-Admin-Client', 'vennus-admin')
        .send({ email: 'nobody@example.com', password: 'wrong-password' })
    }
    // 第 9 次应在到达密码校验前被限流
    const res = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('X-Forwarded-For', ip)
      .set('X-Admin-Client', 'vennus-admin')
      .send({ email: 'nobody@example.com', password: 'wrong-password' })
    expect([429, 401]).toContain(res.status)
    const attempts = await prisma.loginAttempt.count({ where: { ip, succeeded: false } })
    expect(attempts).toBe(8)
  })
})
