/**
 * 一次性运维脚本：清理上一轮导入遗留的 25 款 Keshi 商品及其关联记录。
 *
 * 安全约束：
 *  - 目标 slug 严格来自 docs/products-preflight.json 的 excluded.slugs（不重新推断）
 *  - 删除前校验 Product/OrderItem 引用数；存在订单引用则整体中止
 *  - 单事务删除，任一步失败整体回滚
 *  - 不触碰 products.js、图片文件、前台代码、GitHub 配置
 *
 * 用法：node prisma/cleanup-keshi.mjs [--apply]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const APPLY = process.argv.includes('--apply')
const preflightFile = path.join(__dirname, '..', 'docs', 'products-preflight.json')
const preflight = JSON.parse(fs.readFileSync(preflightFile, 'utf8'))
const slugs = preflight.excluded.slugs

if (slugs.length !== 25) throw new Error(`expected 25 excluded slugs from preflight, got ${slugs.length}`)

process.loadEnvFile(path.join(__dirname, '..', '.env'))
const { PrismaClient } = await import('@prisma/client')
const prisma = new PrismaClient()

const summary = await prisma.$transaction(async (tx) => {
  const targets = await tx.product.findMany({
    where: { slug: { in: slugs } },
    select: { id: true, slug: true, name: true },
  })
  const found = new Set(targets.map((p) => p.slug))
  const missing = slugs.filter((s) => !found.has(s))
  if (missing.length) throw new Error(`preflight slugs missing in DB: ${missing.join(', ')}`)
  if (targets.length !== 25) throw new Error(`expected 25 products in DB, got ${targets.length}`)

  const ids = targets.map((p) => p.id)
  const orderRefs = await tx.orderItem.count({ where: { productId: { in: ids } } })
  if (orderRefs !== 0) throw new Error(`aborting: ${orderRefs} order items reference target products`)

  const before = {
    images: await tx.productImage.count({ where: { productId: { in: ids } } }),
    prices: await tx.productPrice.count({ where: { productId: { in: ids } } }),
    inventories: await tx.inventory.count({ where: { productId: { in: ids } } }),
    adjustments: await tx.inventoryAdjustment.count({ where: { productId: { in: ids } } }),
  }

  if (!APPLY) return { mode: 'DRY RUN', targets: targets.length, before, orderRefs, deleted: 0 }

  await tx.inventoryAdjustment.deleteMany({ where: { productId: { in: ids } } })
  await tx.productImage.deleteMany({ where: { productId: { in: ids } } })
  await tx.productPrice.deleteMany({ where: { productId: { in: ids } } })
  await tx.inventory.deleteMany({ where: { productId: { in: ids } } })
  const result = await tx.product.deleteMany({ where: { id: { in: ids } } })
  if (result.count !== 25) throw new Error(`expected to delete 25 products, deleted ${result.count}`)

  return { mode: 'APPLIED', targets: targets.length, before, orderRefs, deleted: result.count }
}, { timeout: 120000 })

await prisma.$disconnect()
console.log('=== Keshi cleanup ===')
console.log(JSON.stringify(summary, null, 2))
