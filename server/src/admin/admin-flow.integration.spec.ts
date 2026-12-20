import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import argon2 from 'argon2'
import request from 'supertest'

const enabled =
  process.env.RUN_DB_INTEGRATION_TESTS === '1' && Boolean(process.env.DATABASE_URL_TEST)
const describeIntegration = enabled ? describe : describe.skip

function assertLocalTestDatabase(urlString: string): void {
  const url = new URL(urlString)
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  if (!['localhost', '127.0.0.1', '::1'].includes(hostname)) {
    throw new Error('DATABASE_URL_TEST 只允许指向本机数据库')
  }
  if (process.env.NODE_ENV === 'production') throw new Error('禁止在 production 运行集成测试')
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''))
  if (!name.endsWith('_test')) throw new Error('测试数据库名必须以 _test 结尾')
}

describeIntegration('Admin console (real PostgreSQL integration)', () => {
  let app: INestApplication
  let prisma: import('../common/prisma.service').PrismaService
  const adminEmail = 'admin@integration.test'
  const adminPassword = 'IntegrationPass123!'

  beforeAll(async () => {
    const testUrl = process.env.DATABASE_URL_TEST!
    assertLocalTestDatabase(testUrl)
    process.env.NODE_ENV = 'test'
    process.env.DATABASE_URL = testUrl
    process.env.API_PREFIX = 'api'
    process.env.JWT_ACCESS_SECRET = 'p3-integration-access-secret'
    process.env.JWT_REFRESH_SECRET = 'p3-integration-refresh-secret'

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
  })

  afterAll(async () => {
    await app?.close()
  })

  async function resetAndSeed() {
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "PaymentWebhookEvent", "PaymentEvent", "Payment", "StockMovement", "OrderStatusEvent", "OrderItem", "Order", "CustomerAddress", "Customer", "InventoryAdjustment", "AdminSession", "AdminAuditLog", "LoginAttempt", "Inventory", "ProductPrice", "ProductImage", "Product", "Category", "AdminUser" RESTART IDENTITY CASCADE',
    )

    await prisma.adminUser.create({
      data: {
        email: adminEmail,
        passwordHash: await argon2.hash(adminPassword, {
          type: argon2.argon2id,
          memoryCost: 65536,
          timeCost: 3,
          parallelism: 1,
        }),
        role: 'ADMIN',
        isActive: true,
      },
    })

    await prisma.category.createMany({
      data: [
        { name: 'Akoya', slug: 'akoya', sortOrder: 1 },
        { name: 'Tahitian', slug: 'tahitian', sortOrder: 2 },
      ],
    })
  }

  async function login() {
    const agent = request.agent(app.getHttpServer())
    const response = await agent.post('/api/auth/login').send({
      email: adminEmail,
      password: adminPassword,
    })
    expect(response.status).toBe(200)
    return { agent, token: response.body.accessToken as string }
  }

  async function createProduct(
    agent: ReturnType<typeof request.agent>,
    token: string,
    overrides: Record<string, unknown> = {},
  ) {
    const response = await agent
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Integration Pearl Necklace',
        slug: `integration-${randomUUID().slice(0, 8)}`,
        categorySlug: 'akoya',
        status: 'ACTIVE',
        price: { currency: 'USD', amount: 12_500 },
        inventoryQuantity: 10,
        ...overrides,
      })
    expect(response.status).toBe(201)
    return response.body
  }

  beforeEach(async () => {
    await resetAndSeed()
  })

  it('logs in with HttpOnly refresh cookie and never returns refresh token in JSON', async () => {
    const agent = request.agent(app.getHttpServer())
    const response = await agent.post('/api/auth/login').send({
      email: adminEmail,
      password: adminPassword,
    })

    expect(response.status).toBe(200)
    expect(response.body.accessToken).toBeTruthy()
    expect(response.body).not.toHaveProperty('refreshToken')
    const cookies = String((response.headers as Record<string, unknown>)['set-cookie'] ?? '')
    expect(cookies).toContain('vennus_admin_refresh=')
    expect(cookies).toContain('HttpOnly')
  })

  it('rejects invalid login credentials', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: adminEmail, password: 'WrongPassword123!' })

    expect(response.status).toBe(401)
  })

  it('blocks unauthenticated access to admin routes', async () => {
    const response = await request(app.getHttpServer()).get('/api/admin/products')
    expect(response.status).toBe(401)
  })

  it('invalidates access token after logout', async () => {
    const { agent, token } = await login()
    const logout = await agent
      .post('/api/auth/logout')
      .set('X-Admin-Client', 'vennus-admin')
    expect(logout.status).toBe(200)

    const me = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
    expect(me.status).toBe(401)
  })

  it('creates a product with price, category and inventory', async () => {
    const { agent, token } = await login()
    const product = await createProduct(agent, token)

    expect(product.status).toBe('ACTIVE')
    expect(product.category.slug).toBe('akoya')
    expect(product.prices[0].amount).toBe(12_500)
    expect(product.inventory.availableQuantity).toBe(10)
  })

  it('edits product fields, price and stock with an audit record', async () => {
    const { agent, token } = await login()
    const product = await createProduct(agent, token, { status: 'DRAFT' })

    const response = await agent
      .patch(`/api/admin/products/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Edited Pearl Necklace',
        sku: 'EDITED-SKU',
        categorySlug: 'tahitian',
        price: { currency: 'USD', amount: 15_000 },
        inventoryQuantity: 7,
      })

    expect(response.status).toBe(200)
    expect(response.body.name).toBe('Edited Pearl Necklace')
    expect(response.body.category.slug).toBe('tahitian')
    expect(response.body.prices[0].amount).toBe(15_000)
    expect(response.body.inventory.availableQuantity).toBe(7)

    const adjustments = await prisma.inventoryAdjustment.findMany({
      where: { productId: product.id },
    })
    expect(adjustments).toHaveLength(1)
    expect(adjustments[0].operatorAdminId).toBeTruthy()
  })

  it('publishes and unlists a product', async () => {
    const { agent, token } = await login()
    const product = await createProduct(agent, token, { status: 'DRAFT' })

    const published = await agent
      .patch(`/api/admin/products/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'ACTIVE' })
    expect(published.status).toBe(200)
    expect(published.body.status).toBe('ACTIVE')

    const unlisted = await agent
      .patch(`/api/admin/products/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'DRAFT' })
    expect(unlisted.status).toBe(200)
    expect(unlisted.body.status).toBe('DRAFT')
  })

  it('searches products and filters by category', async () => {
    const { agent, token } = await login()
    await createProduct(agent, token, { name: 'Unique Akoya Search Item' })
    await createProduct(agent, token, {
      name: 'Other Tahitian Item',
      categorySlug: 'tahitian',
    })

    const searched = await agent
      .get('/api/admin/products?search=Unique&take=100')
      .set('Authorization', `Bearer ${token}`)
    expect(searched.status).toBe(200)
    expect(searched.body).toHaveLength(1)
    expect(searched.body[0].name).toBe('Unique Akoya Search Item')

    const filtered = await agent
      .get('/api/admin/products?categorySlug=tahitian&take=100')
      .set('Authorization', `Bearer ${token}`)
    expect(filtered.status).toBe(200)
    expect(filtered.body).toHaveLength(1)
    expect(filtered.body[0].category.slug).toBe('tahitian')
  })

  it('adjusts inventory with reason and operator, and rejects negative stock', async () => {
    const { agent, token } = await login()
    const product = await createProduct(agent, token)

    const adjusted = await agent
      .patch(`/api/admin/inventory/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ availableQuantity: 4, reason: 'Stock count' })
    expect(adjusted.status).toBe(200)
    expect(adjusted.body.inventory.availableQuantity).toBe(4)
    expect(adjusted.body.adjustment.reason).toBe('Stock count')

    const invalid = await agent
      .patch(`/api/admin/inventory/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ availableQuantity: -1, reason: 'Bad adjustment' })
    expect(invalid.status).toBe(400)

    const still = await prisma.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    })
    expect(still.availableQuantity).toBe(4)
  })

  it('lists and filters orders, and reads order details', async () => {
    const { agent, token } = await login()
    const product = await createProduct(agent, token, { status: 'ACTIVE' })

    const placed = await request(app.getHttpServer())
      .post('/api/orders')
      .send({
        currency: 'USD',
        email: 'p3-buyer@example.com',
        items: [{ productId: product.id, quantity: 1 }],
      })
    expect(placed.status).toBe(201)

    const listed = await agent
      .get(`/api/admin/orders?search=${encodeURIComponent(placed.body.orderNumber)}`)
      .set('Authorization', `Bearer ${token}`)
    expect(listed.status).toBe(200)
    expect(listed.body).toHaveLength(1)
    expect(listed.body[0].customer.email).toBe('p3-buyer@example.com')

    const detail = await agent
      .get(`/api/admin/orders/${placed.body.id}`)
      .set('Authorization', `Bearer ${token}`)
    expect(detail.status).toBe(200)
    expect(detail.body.items).toHaveLength(1)
    expect(detail.body.paymentStatus).toBe('PENDING')
  })

  it('refuses to delete a product that is referenced by an order', async () => {
    const { agent, token } = await login()
    const product = await createProduct(agent, token, { status: 'ACTIVE' })

    await request(app.getHttpServer())
      .post('/api/orders')
      .send({
        currency: 'USD',
        email: 'delete-guard@example.com',
        items: [{ productId: product.id, quantity: 1 }],
      })
      .expect(201)

    const blocked = await agent
      .delete(`/api/admin/products/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
    expect(blocked.status).toBe(409)

    const stillThere = await prisma.product.findUnique({ where: { id: product.id } })
    expect(stillThere).not.toBeNull()
  })

  it('deletes a product that has no order references', async () => {
    const { agent, token } = await login()
    const product = await createProduct(agent, token)

    const removed = await agent
      .delete(`/api/admin/products/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
    expect(removed.status).toBe(200)

    const gone = await prisma.product.findUnique({ where: { id: product.id } })
    expect(gone).toBeNull()
  })

  it('counts products for pagination and derives 6-state order display status', async () => {
    const { agent, token } = await login()
    await createProduct(agent, token, { name: 'Page Count One' })
    await createProduct(agent, token, { name: 'Page Count Two' })

    const count = await agent
      .get('/api/admin/products/meta/count')
      .set('Authorization', `Bearer ${token}`)
    expect(count.status).toBe(200)
    expect(count.body.total).toBe(2)

    const product = await createProduct(agent, token, { status: 'ACTIVE' })
    const placed = await request(app.getHttpServer())
      .post('/api/orders')
      .send({
        currency: 'USD',
        email: 'display-status@example.com',
        items: [{ productId: product.id, quantity: 1 }],
      })
    expect(placed.status).toBe(201)

    const detail = await agent
      .get(`/api/admin/orders/${placed.body.id}`)
      .set('Authorization', `Bearer ${token}`)
    expect(detail.body.displayStatus).toBe('AWAITING_PAYMENT')

    // 支付状态只能通过具有支付证据的回调改变；后台履约接口不得触碰支付状态。
    const fulfilled = await agent
      .patch(`/api/admin/orders/${placed.body.id}/fulfillment`)
      .set('Authorization', `Bearer ${token}`)
      .send({ fulfillmentStatus: 'SHIPPED' })
    expect(fulfilled.status).toBe(200)
    expect(fulfilled.body.paymentStatus).toBe('PENDING')
    expect(fulfilled.body.displayStatus).toBe('AWAITING_PAYMENT')
  })

  it('lists customers and reads customer details with orders', async () => {
    const { agent, token } = await login()
    const product = await createProduct(agent, token, { status: 'ACTIVE' })
    await request(app.getHttpServer())
      .post('/api/orders')
      .send({
        currency: 'USD',
        email: 'p3-customer@example.com',
        items: [{ productId: product.id, quantity: 2 }],
      })

    const listed = await agent
      .get('/api/admin/customers?search=p3-customer')
      .set('Authorization', `Bearer ${token}`)
    expect(listed.status).toBe(200)
    expect(listed.body).toHaveLength(1)

    const detail = await agent
      .get(`/api/admin/customers/${listed.body[0].id}`)
      .set('Authorization', `Bearer ${token}`)
    expect(detail.status).toBe(200)
    expect(detail.body.orders).toHaveLength(1)
    expect(detail.body.orders[0].items).toHaveLength(1)
  })
})
