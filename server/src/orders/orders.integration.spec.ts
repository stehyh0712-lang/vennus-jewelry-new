import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import request from 'supertest'

/**
 * 真实 PostgreSQL 集成测试（默认跳过）。
 *
 * 启用条件：
 *   RUN_DB_INTEGRATION_TESTS=1
 *   DATABASE_URL_TEST=<仅本地、数据库名以 _test 结尾的连接串>
 *
 * 保护：测试会清空 DATABASE_URL_TEST 指向的数据库中的业务表。
 * 因此这里强制校验 localhost/127.0.0.1/::1 且数据库名以 _test 结尾；
 * 未配置时测试跳过，不会连接任何数据库。
 */
const integrationEnabled =
  process.env.RUN_DB_INTEGRATION_TESTS === '1' && Boolean(process.env.DATABASE_URL_TEST)

const describeIntegration = integrationEnabled ? describe : describe.skip

function assertLocalTestDatabase(urlString: string): void {
  const url = new URL(urlString)
  const hostname = url.hostname.replace(/^\[|\]$/g, '')

  if (!['localhost', '127.0.0.1', '::1'].includes(hostname)) {
    throw new Error('DATABASE_URL_TEST 只允许指向本机数据库')
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('集成测试禁止在 production 环境运行')
  }

  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, ''))
  if (!databaseName.endsWith('_test')) {
    throw new Error('DATABASE_URL_TEST 指向的数据库名必须以 _test 结尾')
  }
}

describeIntegration('Orders API (real PostgreSQL integration)', () => {
  let app: INestApplication
  let prisma: import('../common/prisma.service').PrismaService

  beforeAll(async () => {
    const testUrl = process.env.DATABASE_URL_TEST!
    assertLocalTestDatabase(testUrl)

    process.env.NODE_ENV = 'test'
    process.env.DATABASE_URL = testUrl
    process.env.API_PREFIX = 'api'
    process.env.JWT_ACCESS_SECRET = 'integration-access-secret-not-for-production'
    process.env.JWT_REFRESH_SECRET = 'integration-refresh-secret-not-for-production'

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
    if (!prisma.isConnected) {
      throw new Error('Prisma 未连接到 DATABASE_URL_TEST')
    }
  })

  afterEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "PaymentWebhookEvent", "PaymentEvent", "Payment", "StockMovement", "OrderStatusEvent", "OrderItem", "Order", "CustomerAddress", "Customer", "InventoryAdjustment", "AdminSession", "AdminAuditLog", "LoginAttempt", "Inventory", "ProductPrice", "ProductImage", "Product", "Category", "AdminUser" RESTART IDENTITY CASCADE',
    )
  })

  afterAll(async () => {
    await app?.close()
  })

  async function createProduct(options: {
    priceCents: number | null
    stock: number
  }) {
    const suffix = randomUUID().slice(0, 8)
    const category = await prisma.category.create({
      data: { name: `Test ${suffix}`, slug: `test-${suffix}` },
    })
    const product = await prisma.product.create({
      data: {
        name: `Integration Product ${suffix}`,
        slug: `integration-${suffix}`,
        sku: `SKU-${suffix}`,
        supplierCode: `SUP-${suffix}`,
        categoryId: category.id,
        status: 'ACTIVE',
        prices:
          options.priceCents === null
            ? undefined
            : { create: { currency: 'USD', amount: options.priceCents } },
      },
    })
    await prisma.inventory.create({
      data: { productId: product.id, availableQuantity: options.stock },
    })
    return product
  }

  function postOrder(body: Record<string, unknown>) {
    return request(app.getHttpServer()).post('/api/orders').send(body)
  }

  // 直接签发测试管理员 access token，测试代码不保存任何固定口令。
  async function adminAuth() {
    const admin = await prisma.adminUser.create({
      data: {
        email: `p62-admin-${randomUUID().slice(0, 8)}@example.com`,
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
    const jwt = app.get<JwtService>(JwtService, { strict: false })
    const token = await jwt.signAsync({
      sub: admin.id,
      email: admin.email,
      role: 'ADMIN',
      sid,
    })
    return { token, admin }
  }

  function patchFulfillment(id: string, token: string, fulfillmentStatus: string) {
    return request(app.getHttpServer())
      .patch(`/api/admin/orders/${id}/fulfillment`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Admin-Client', 'vennus-admin')
      .send({ fulfillmentStatus })
  }

  it('creates an order with server-calculated prices and atomically deducts stock', async () => {
    const product = await createProduct({ priceCents: 36_600, stock: 5 })

    const response = await postOrder({
      currency: 'USD',
      email: 'buyer@example.com',
      items: [{ productId: product.id, quantity: 2 }],
      // 客户端报价字段即使传入也会被剥离；运费由服务端固定为 0。
      shippingFee: 25_000,
      totalAmount: 1,
      unitPrice: 1,
    })

    expect(response.status).toBe(201)
    expect(response.body.subtotal).toBe(73_200)
    expect(response.body.shippingFee).toBe(0)
    expect(response.body.totalAmount).toBe(73_200)
    expect(response.body.paymentStatus).toBe('PENDING')
    expect(response.body.items).toHaveLength(1)
    expect(response.body.items[0].unitPrice).toBe(36_600)
    expect(response.body.items[0].lineTotal).toBe(73_200)
    expect(response.body.items[0].productNameSnapshot).toBe(product.name)

    const inventory = await prisma.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    })
    expect(inventory.availableQuantity).toBe(3)
  })

  it('rejects a product without a price in the requested currency and keeps stock unchanged', async () => {
    const product = await createProduct({ priceCents: null, stock: 4 })

    const response = await postOrder({
      currency: 'USD',
      email: 'buyer@example.com',
      items: [{ productId: product.id, quantity: 1 }],
    })

    expect(response.status).toBe(400)
    expect(await prisma.order.count()).toBe(0)

    const inventory = await prisma.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    })
    expect(inventory.availableQuantity).toBe(4)
  })

  it('rejects insufficient stock without creating an order or changing stock', async () => {
    const product = await createProduct({ priceCents: 10_000, stock: 1 })

    const response = await postOrder({
      currency: 'USD',
      email: 'buyer@example.com',
      items: [{ productId: product.id, quantity: 2 }],
    })

    expect(response.status).toBe(409)
    expect(await prisma.order.count()).toBe(0)

    const inventory = await prisma.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    })
    expect(inventory.availableQuantity).toBe(1)
  })

  it('prevents overselling when two orders race for the last item', async () => {
    const product = await createProduct({ priceCents: 10_000, stock: 1 })

    const results = await Promise.allSettled([
      postOrder({
        currency: 'USD',
        email: 'buyer-a@example.com',
        items: [{ productId: product.id, quantity: 1 }],
      }),
      postOrder({
        currency: 'USD',
        email: 'buyer-b@example.com',
        items: [{ productId: product.id, quantity: 1 }],
      }),
    ])

    const statuses = results.map((result) => {
      if (result.status === 'fulfilled') return result.value.status
      return result.reason?.response?.status ?? 'rejected'
    })

    expect(statuses.filter((status) => status === 201)).toHaveLength(1)
    expect(statuses.filter((status) => status === 409)).toHaveLength(1)
    expect(await prisma.order.count()).toBe(1)

    const inventory = await prisma.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    })
    expect(inventory.availableQuantity).toBe(0)
  })

  it('rejects duplicate product ids before any database write', async () => {
    const product = await createProduct({ priceCents: 10_000, stock: 10 })

    const response = await postOrder({
      currency: 'USD',
      email: 'buyer@example.com',
      items: [
        { productId: product.id, quantity: 1 },
        { productId: product.id, quantity: 1 },
      ],
    })

    expect(response.status).toBe(400)
    expect(await prisma.order.count()).toBe(0)

    const inventory = await prisma.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    })
    expect(inventory.availableQuantity).toBe(10)
  })

  it('stores customer contact and shipping address, and exposes confirmation only by token', async () => {
    const product = await createProduct({ priceCents: 12_500, stock: 3 })

    const response = await postOrder({
      currency: 'USD',
      email: 'shipping-buyer@example.com',
      fullName: 'Ada Lovelace',
      phone: '+1 555 0100',
      shippingAddress: {
        countryCode: 'US',
        province: 'CA',
        city: 'San Francisco',
        postalCode: '94103',
        addressLine1: '1 Market Street',
        addressLine2: 'Suite 20',
      },
      items: [{ productId: product.id, quantity: 1 }],
      totalAmount: 1,
    })

    expect(response.status).toBe(201)
    expect(response.body.confirmationToken).toBeTruthy()
    expect(response.body.shippingEmail).toBe('shipping-buyer@example.com')
    expect(response.body.shippingAddressLine1).toBe('1 Market Street')

    const stored = await prisma.order.findUniqueOrThrow({ where: { id: response.body.id } })
    expect(stored.customerId).toBeTruthy()
    expect(stored.shippingCity).toBe('San Francisco')
    expect(stored.shippingCountryCode).toBe('US')
    expect(stored.totalAmount).toBe(12_500)

    const ok = await request(app.getHttpServer())
      .get(`/api/orders/confirmation/${response.body.confirmationToken}`)
    expect(ok.status).toBe(200)
    expect(ok.body.orderNumber).toBe(response.body.orderNumber)
    expect(ok.body.items[0].lineTotal).toBe(12_500)

    const bad = await request(app.getHttpServer())
      .get('/api/orders/confirmation/not-a-real-token')
    expect(bad.status).toBe(404)
  })

  it('writes an order-scoped stock movement for every deduction', async () => {
    const product = await createProduct({ priceCents: 10_000, stock: 5 })
    const placed = await postOrder({
      currency: 'USD',
      email: 'ledger-buyer@example.com',
      items: [{ productId: product.id, quantity: 2 }],
    })
    expect(placed.status).toBe(201)
    expect(placed.body.environment).toBe('LIVE')

    const movements = await prisma.stockMovement.findMany({ where: { orderId: placed.body.id } })
    expect(movements).toHaveLength(1)
    expect(movements[0]).toMatchObject({
      productId: product.id,
      skuSnapshot: product.sku,
      orderId: placed.body.id,
      orderNumber: placed.body.orderNumber,
      previousQuantity: 5,
      delta: -2,
      newQuantity: 3,
      type: 'ORDER_DEDUCT',
    })
    expect(movements[0].createdAt).toBeTruthy()
  })

  it('keeps exactly one deduction when two orders race for the last item', async () => {
    const product = await createProduct({ priceCents: 10_000, stock: 1 })
    const results = await Promise.allSettled([
      postOrder({
        currency: 'USD',
        email: 'race-a@example.com',
        items: [{ productId: product.id, quantity: 1 }],
      }),
      postOrder({
        currency: 'USD',
        email: 'race-b@example.com',
        items: [{ productId: product.id, quantity: 1 }],
      }),
    ])
    const statuses = results.map((result) =>
      result.status === 'fulfilled' ? result.value.status : 'rejected',
    )
    expect(statuses.filter((status) => status === 201)).toHaveLength(1)
    expect(statuses.filter((status) => status === 409)).toHaveLength(1)

    const movements = await prisma.stockMovement.findMany()
    expect(movements).toHaveLength(1)
    expect(movements[0].delta).toBe(-1)
    const inventory = await prisma.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    })
    expect(inventory.availableQuantity).toBe(0)
  })

  it('restores stock once on first cancellation and records the operator event', async () => {
    const product = await createProduct({ priceCents: 10_000, stock: 5 })
    const placed = await postOrder({
      currency: 'USD',
      email: 'cancel-buyer@example.com',
      items: [{ productId: product.id, quantity: 2 }],
    })
    expect(placed.status).toBe(201)
    const { token, admin } = await adminAuth()

    const cancelled = await patchFulfillment(placed.body.id, token, 'CANCELLED')
    expect(cancelled.status).toBe(200)

    const stockAfterCancel = await prisma.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    })
    expect(stockAfterCancel.availableQuantity).toBe(5)
    const stored = await prisma.order.findUniqueOrThrow({ where: { id: placed.body.id } })
    expect(stored.inventoryRestoredAt).toBeTruthy()

    const movements = await prisma.stockMovement.findMany({
      where: { orderId: placed.body.id },
      orderBy: { createdAt: 'asc' },
    })
    expect(movements).toHaveLength(2)
    expect(movements.map((movement) => movement.type)).toEqual(['ORDER_DEDUCT', 'ORDER_RESTORE'])
    expect(movements[1]).toMatchObject({
      previousQuantity: 3,
      delta: 2,
      newQuantity: 5,
      orderNumber: placed.body.orderNumber,
    })

    const events = await prisma.orderStatusEvent.findMany({ where: { orderId: placed.body.id } })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      fromStatus: 'UNFULFILLED',
      toStatus: 'CANCELLED',
      operatorAdminId: admin.id,
      operatorEmail: admin.email,
    })

    const again = await patchFulfillment(placed.body.id, token, 'CANCELLED')
    expect(again.status).toBe(200)
    const stockAfterRepeat = await prisma.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    })
    expect(stockAfterRepeat.availableQuantity).toBe(5)
    expect(await prisma.stockMovement.count({ where: { orderId: placed.body.id } })).toBe(2)
    expect(await prisma.orderStatusEvent.count({ where: { orderId: placed.body.id } })).toBe(1)

    const revival = await patchFulfillment(placed.body.id, token, 'UNFULFILLED')
    expect(revival.status).toBe(400)
  })

  it('enforces the fulfillment state machine through the admin API', async () => {
    const product = await createProduct({ priceCents: 10_000, stock: 3 })
    const placed = await postOrder({
      currency: 'USD',
      email: 'state-machine@example.com',
      items: [{ productId: product.id, quantity: 1 }],
    })
    const { token } = await adminAuth()

    expect((await patchFulfillment(placed.body.id, token, 'SHIPPED')).status).toBe(200)
    expect((await patchFulfillment(placed.body.id, token, 'PACKED')).status).toBe(400)
    expect((await patchFulfillment(placed.body.id, token, 'DELIVERED')).status).toBe(200)
    expect((await patchFulfillment(placed.body.id, token, 'CANCELLED')).status).toBe(400)

    expect(await prisma.orderStatusEvent.count({ where: { orderId: placed.body.id } })).toBe(2)
    const inventory = await prisma.inventory.findUniqueOrThrow({
      where: { productId: product.id },
    })
    expect(inventory.availableQuantity).toBe(2)
  })

  it('isolates TEST orders from order, revenue and customer views', async () => {
    const product = await createProduct({ priceCents: 10_000, stock: 5 })
    const email = `isolated-${randomUUID().slice(0, 8)}@example.com`
    const placed = await postOrder({
      currency: 'USD',
      email,
      items: [{ productId: product.id, quantity: 1 }],
    })
    await prisma.order.update({
      where: { id: placed.body.id },
      data: { environment: 'TEST' },
    })
    const { token } = await adminAuth()
    const auth = { Authorization: `Bearer ${token}` }
    const orderQuery = encodeURIComponent(placed.body.orderNumber)

    const liveOrders = await request(app.getHttpServer())
      .get(`/api/admin/orders?search=${orderQuery}`)
      .set(auth)
    expect(liveOrders.body).toHaveLength(0)

    const testOrders = await request(app.getHttpServer())
      .get(`/api/admin/orders?search=${orderQuery}&environment=TEST`)
      .set(auth)
    expect(testOrders.body).toHaveLength(1)
    expect(testOrders.body[0].environment).toBe('TEST')

    const allOrders = await request(app.getHttpServer())
      .get(`/api/admin/orders?search=${orderQuery}&environment=ALL`)
      .set(auth)
    expect(allOrders.body).toHaveLength(1)
    expect(allOrders.body.reduce((sum: number, order: { totalAmount: number }) => sum + order.totalAmount, 0)).toBe(
      10_000,
    )

    const liveCustomers = await request(app.getHttpServer())
      .get(`/api/admin/customers?search=${encodeURIComponent(email)}`)
      .set(auth)
    expect(liveCustomers.body).toHaveLength(0)

    const testCustomers = await request(app.getHttpServer())
      .get(`/api/admin/customers?search=${encodeURIComponent(email)}&environment=TEST`)
      .set(auth)
    expect(testCustomers.body).toHaveLength(1)
    expect(testCustomers.body[0]._count.orders).toBe(1)

    const customerId = testCustomers.body[0].id
    const liveDetail = await request(app.getHttpServer())
      .get(`/api/admin/customers/${customerId}`)
      .set(auth)
    expect(liveDetail.body.orders).toHaveLength(0)

    const testDetail = await request(app.getHttpServer())
      .get(`/api/admin/customers/${customerId}?environment=TEST`)
      .set(auth)
    expect(testDetail.body.orders).toHaveLength(1)
  })

  it('requires a real reason and records manual stock maintenance in the ledger', async () => {
    const product = await createProduct({ priceCents: 10_000, stock: 2 })
    const { token, admin } = await adminAuth()
    const patch = (body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .patch(`/api/admin/inventory/${product.id}`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Admin-Client', 'vennus-admin')
        .send(body)

    expect((await patch({ availableQuantity: 7, reason: '   ' })).status).toBe(400)
    const valid = await patch({ availableQuantity: 7, reason: 'Stock count' })
    expect(valid.status).toBe(200)
    expect(valid.body.adjustment.reason).toBe('Stock count')

    const movements = await prisma.stockMovement.findMany({ where: { productId: product.id } })
    expect(movements).toHaveLength(1)
    expect(movements[0]).toMatchObject({
      skuSnapshot: product.sku,
      previousQuantity: 2,
      delta: 5,
      newQuantity: 7,
      type: 'MANUAL_ADJUSTMENT',
      reason: 'Stock count',
      operatorAdminId: admin.id,
    })
    expect(await prisma.inventoryAdjustment.count({ where: { productId: product.id } })).toBe(1)
  })
})
