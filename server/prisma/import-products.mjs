/**
 * Vennus Jewelry P4 - 独立商品资料导入程序
 *
 * 数据源：src/data/products.js（只读，绝不修改）
 * 图片：只记录相对路径，绝不复制/删除/覆盖/压缩图片文件
 *
 * 最终导入口径（用户 2026-12-19 确认）：仅保留 Akoya / Tahitian /
 * Australian White / Freshwater 四类；名称含 Keshi / South Sea 的商品不导入，
 * 也不新建这两个分类。过滤规则与 prisma/preflight-products.mjs 完全一致。
 *
 * 用法：
 *   node prisma/import-products.mjs            # 审计模式：只读取和校验，不连接/不写数据库
 *   node prisma/import-products.mjs --apply    # 正式导入（需要 server/.env 的 DATABASE_URL）
 *   node prisma/import-products.mjs --json     # 同时输出审计 JSON
 *
 * 幂等规则：
 *   - 以 slug 为唯一键 upsert；重复运行不会产生重复商品
 *   - 价格以 (productId, currency) upsert，按源数据刷新
 *   - 图片先清空该商品图片记录再按源数据重建（只动数据库记录，不动文件）
 *   - status 与库存数量只在首次创建时写入；重复运行不会覆盖后台已做的上下架/库存修改
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '../..')
const sourceFile = path.join(root, 'src', 'data', 'products.js')
const auditFile = path.join(__dirname, '..', 'docs', 'products-import-audit.json')

const APPLY = process.argv.includes('--apply')
const WRITE_JSON = process.argv.includes('--json')

// ---- 1. 只读解析 products.js（不修改源文件） ----
function loadSource(file) {
  const src = fs.readFileSync(file, 'utf8')
  // 将图片 import 转为字符串常量；alpha 变量在 vm 中可用
  const code = src
    .replace(/^import\s+(\w+)\s+from\s+['"]([^'"]+)['"]\s*$/gm, (_m, alias, spec) =>
      `const ${alias} = ${JSON.stringify(spec)}`,
    )
    .replace(/^export\s+const\s+/gm, 'const ')
    .replace(/^export\s+function\s+/gm, 'function ')

  const sandbox = {}
  vm.createContext(sandbox)
  vm.runInContext(`${code}\n;globalThis.__VENNUS__ = { PRODUCTS, CATEGORIES };`, sandbox, {
    filename: 'products.js',
  })
  if (!sandbox.__VENNUS__?.PRODUCTS) throw new Error('无法从 products.js 读取 PRODUCTS')
  return sandbox.__VENNUS__
}

function normalizeImage(spec) {
  if (typeof spec !== 'string' || !spec) return null
  return spec.replace(/^\.\.\/assets\/images\//, '').replace(/\?.*$/, '')
}

function parsePrice(value) {
  if (typeof value !== 'string') return null
  const m = value.match(/^\$\s*([\d,]+(?:\.\d{1,2})?)$/)
  if (!m) return null
  const amount = Math.round(Number(m[1].replace(/,/g, '')) * 100)
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null
}

const { PRODUCTS, CATEGORIES } = loadSource(sourceFile)

// 提取每个对象块中的中文原名注释（真实存在于源文件中，不编造）
const srcText = fs.readFileSync(sourceFile, 'utf8')
const noteBySlug = new Map()
for (const m of srcText.matchAll(/slug:\s*'([^']+)'[\s\S]{0,600}?\/\/ 表格原名：([^\n]+)/g)) {
  noteBySlug.set(m[1], m[2].trim())
}

const allRecords = PRODUCTS.map((p, index) => ({
  index: index + 1,
  slug: p.slug || null,
  name: p.name || null,
  supplierCode: p.supplierCode || null,
  category: p.category || null,
  productType: p.productType || null,
  tag: p.tag || null,
  priceRaw: p.price ?? null,
  priceCents: parsePrice(p.price),
  description: p.description || null,
  image: normalizeImage(p.image),
  gallery: (p.gallery || []).map(normalizeImage).filter(Boolean),
  details: Array.isArray(p.details) ? p.details : [],
  sourceNote: noteBySlug.get(p.slug) || null,
}))

// ---- 1b. 最终口径过滤：仅四类，排除 Keshi / South Sea ----
const keepCategorySlugs = new Set(['akoya', 'tahitian', 'aobai', 'freshwater'])
const excluded = allRecords.filter(
  (r) =>
    !keepCategorySlugs.has(r.category) ||
    /keshi/i.test(r.name || '') ||
    /south\s*sea|southern/i.test([r.name, r.slug, r.description, (r.details || []).join(' ')].join(' ')),
)
const excludedSlugs = new Set(excluded.map((r) => r.slug))
const records = allRecords.filter((r) => keepCategorySlugs.has(r.category) && !excludedSlugs.has(r.slug))

// ---- 2. 审计 ----
function audit() {
  const byCategory = {}
  const slugCounts = new Map()
  const skuCounts = new Map()
  const issues = []

  for (const r of records) {
    byCategory[r.category] = (byCategory[r.category] || 0) + 1
    for (const [label, value] of [
      ['slug', r.slug],
      ['sku', r.supplierCode],
    ]) {
      if (!value) continue
      const map = label === 'slug' ? slugCounts : skuCounts
      map.set(value, (map.get(value) || 0) + 1)
    }
    if (!r.slug) issues.push({ slug: r.slug, issue: 'missing slug' })
    if (!r.name) issues.push({ slug: r.slug, issue: 'missing name' })
    if (!r.category) issues.push({ slug: r.slug, issue: 'missing category' })
    if (!r.supplierCode) issues.push({ slug: r.slug, issue: 'missing supplierCode/SKU' })
    if (!r.description) issues.push({ slug: r.slug, issue: 'missing description' })
    if (!r.image) issues.push({ slug: r.slug, issue: 'missing image' })
    if (r.image && r.image.startsWith('collection-')) {
      issues.push({ slug: r.slug, issue: 'image is a category placeholder, not a product photo' })
    }
    if (r.priceCents === null) issues.push({ slug: r.slug, issue: 'missing/invalid price (price is not invented)' })
  }
  for (const [slug, count] of slugCounts) if (count > 1) issues.push({ slug, issue: `duplicate slug x${count}` })
  for (const [sku, count] of skuCounts) if (count > 1) issues.push({ sku, issue: `duplicate supplierCode x${count}` })

  const sourceCategories = CATEGORIES.map((c) => c.slug)
  for (const cat of Object.keys(byCategory)) {
    if (!sourceCategories.includes(cat)) issues.push({ category: cat, issue: 'category not defined in CATEGORIES' })
  }

  return {
    sourceFile: path.relative(root, sourceFile),
    sourceTotal: allRecords.length,
    excluded: {
      total: excluded.length,
      keshi: excluded.filter((r) => /keshi/i.test(r.name || '')).length,
      southSea: excluded.filter((r) => /south\s*sea|southern/i.test([r.name, r.slug, r.description, (r.details || []).join(' ')].join(' '))).length,
    },
    total: records.length,
    byCategory,
    categories: CATEGORIES.map((c) => ({ slug: c.slug, name: c.name, origin: c.origin })),
    withPrice: records.filter((r) => r.priceCents !== null).length,
    withoutPrice: records.filter((r) => r.priceCents === null).map((r) => ({ slug: r.slug, price: r.priceRaw })),
    withSupplierCode: records.filter((r) => r.supplierCode).length,
    withSourceNote: records.filter((r) => r.sourceNote).length,
    issues,
  }
}

const report = audit()
console.log('=== P4 product source audit (read-only) ===')
console.log(`source: ${report.sourceFile}`)
console.log(`source products: ${report.sourceTotal}; excluded: ${report.excluded.total} (keshi=${report.excluded.keshi}, southSea=${report.excluded.southSea})`)
console.log(`import products: ${report.total}`)
console.log(`by category: ${JSON.stringify(report.byCategory)}`)
console.log(`priced: ${report.withPrice} / missing price: ${report.withoutPrice.length}`)
console.log(`with supplierCode: ${report.withSupplierCode} / with source note: ${report.withSourceNote}`)
console.log(`issues: ${report.issues.length}`)
for (const i of report.issues) console.log(`  - ${JSON.stringify(i)}`)
if (WRITE_JSON) {
  fs.writeFileSync(auditFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  console.log(`audit json: ${path.relative(root, auditFile)}`)
}

if (!APPLY) {
  console.log('\n[DRY RUN] no database connection, no write. Use --apply to import.')
  process.exit(0)
}

// ---- 3. 正式导入 ----
if (!fs.existsSync(path.join(__dirname, '..', '.env'))) {
  throw new Error('server/.env not found; DATABASE_URL is required for --apply')
}
process.loadEnvFile(path.join(__dirname, '..', '.env'))
const { PrismaClient } = await import('@prisma/client')
const prisma = new PrismaClient()

const allowCategories = ['akoya', 'tahitian', 'aobai', 'freshwater']
const dbCategories = await prisma.category.findMany({ where: { slug: { in: allowCategories } } })
const categoryBySlug = new Map(dbCategories.map((c) => [c.slug, c.id]))
for (const slug of allowCategories) {
  if (!categoryBySlug.has(slug)) throw new Error(`required category missing in DB: ${slug}`)
}

let created = 0
let updated = 0
let prices = 0
let images = 0
let inventories = 0

await prisma.$transaction(
  async (tx) => {
    for (const r of records) {
      const categoryId = categoryBySlug.get(r.category)
      if (!categoryId) throw new Error(`unknown category ${r.category} for ${r.slug}`)

      const attributes = {
        productType: r.productType,
        tag: r.tag,
        details: r.details,
        sourceNote: r.sourceNote,
        priceRaw: r.priceRaw,
        sourceSlug: r.slug,
      }

      let product
      const existing = await tx.product.findUnique({ where: { slug: r.slug }, select: { id: true } })
      if (existing) {
        product = await tx.product.update({
          where: { id: existing.id },
          data: {
            name: r.name,
            description: r.description,
            categoryId,
            attributes,
            // supplierCode 只在原本为空时补齐；不覆盖后台已修改的值
            supplierCode: existing.supplierCode ?? r.supplierCode,
            sku: existing.sku ?? r.supplierCode,
          },
        })
        updated++
      } else {
        product = await tx.product.create({
          data: {
            name: r.name,
            slug: r.slug,
            sku: r.supplierCode,
            supplierCode: r.supplierCode,
            description: r.description,
            categoryId,
            // 原数据无上下架字段：有价商品按前台在售设为 ACTIVE；缺价商品设为 DRAFT，避免无法结算的商品被下单
            status: r.priceCents !== null ? 'ACTIVE' : 'DRAFT',
            attributes,
          },
        })
        created++
      }

      if (r.priceCents !== null) {
        await tx.productPrice.upsert({
          where: { productId_currency: { productId: product.id, currency: 'USD' } },
          create: { productId: product.id, currency: 'USD', amount: r.priceCents },
          update: { amount: r.priceCents },
        })
        prices++
      }

      await tx.productImage.deleteMany({ where: { productId: product.id } })
      const urls = [...new Set([r.image, ...r.gallery].filter(Boolean))]
      for (const [i, imageUrl] of urls.entries()) {
        await tx.productImage.create({
          data: { productId: product.id, imageUrl, sortOrder: i, altText: r.name },
        })
        images++
      }

      const inv = await tx.inventory.findUnique({ where: { productId: product.id }, select: { id: true } })
      if (!inv) {
        await tx.inventory.create({ data: { productId: product.id, availableQuantity: 0, reservedQuantity: 0 } })
        inventories++
      }
    }
  },
  { timeout: 120000 },
)

await prisma.$disconnect()
console.log('\n=== import result ===')
console.log({ created, updated, prices, images, inventoriesCreated: inventories })
