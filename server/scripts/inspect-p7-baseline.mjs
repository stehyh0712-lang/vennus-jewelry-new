import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()
try {
  const [
    products, prices, images, inventory, customers, orders, orderItems,
    payments, auditLogs, loginAttempts, stockMovements, statusEvents,
  ] = await Promise.all([
    prisma.product.count(),
    prisma.productPrice.count(),
    prisma.productImage.count(),
    prisma.inventory.count(),
    prisma.customer.count(),
    prisma.order.count(),
    prisma.orderItem.count(),
    prisma.payment.count(),
    prisma.adminAuditLog.count(),
    prisma.loginAttempt.count(),
    prisma.stockMovement.count(),
    prisma.orderStatusEvent.count(),
  ])

  const orderRows = await prisma.order.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      orderNumber: true,
      environment: true,
      currency: true,
      totalAmount: true,
      paymentStatus: true,
      fulfillmentStatus: true,
      createdAt: true,
    },
  })

  const paymentRows = await prisma.payment.findMany({
    select: {
      id: true,
      orderId: true,
      provider: true,
      invoiceNumber: true,
      expectedAmount: true,
      currency: true,
      paymentStatus: true,
    },
  })

  const enumRows = await prisma.$queryRawUnsafe(`
    SELECT t.typname AS name, string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS values
    FROM pg_type t
    JOIN pg_enum e ON e.enumtypid = t.oid
    WHERE t.typname IN ('PaymentStatus', 'FulfillmentStatus', 'OrderEnvironment')
    GROUP BY t.typname
    ORDER BY t.typname
  `)

  console.log(JSON.stringify({
    counts: {
      products, prices, images, inventory, customers, orders, orderItems,
      payments, auditLogs, loginAttempts, stockMovements, statusEvents,
    },
    orders: orderRows,
    payments: paymentRows,
    enums: enumRows,
  }, null, 2))
} finally {
  await prisma.$disconnect()
}
