/**
 * Vennus Jewelry P4 - DRY RUN 最终预检报告（严格只读，绝不连接/写入数据库）
 *
 * 已确定口径（用户 2026-12-19 确认）：
 *   仅保留 Akoya / Tahitian / Australian White / Freshwater 四个分类；
 *   不要 Keshi、不要 South Sea —— 排除名称含 Keshi / South Sea 的商品，不新建这两类。
 *
 * 用法：node prisma/preflight-products.mjs
 * 输出：docs/products-preflight.md（人读报告）+ docs/products-preflight.json（结构化）
 *
 * 保护：不修改 products.js，不读写图片文件本身（仅检查路径是否存在），
 *       不连接数据库，不 import @prisma/client。
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '../..')
const sourceFile = path.join(root, 'src', 'data', 'products.js')
const imageRoot = path.join(root, 'src', 'assets', 'images')
const docsDir = path.join(__dirname, '..', 'docs')
const mdFile = path.join(docsDir, 'products-preflight.md')
const jsonFile = path.join(docsDir, 'products-preflight.json')

const KEEP_CATEGORIES = [
  { target: 'Akoya', slug: 'akoya', sourceSlug: 'akoya' },
  { target: 'Tahitian', slug: 'tahitian', sourceSlug: 'tahitian' },
  { target: 'Australian White', slug: 'aobai', sourceSlug: 'aobai' },
  { target: 'Freshwater', slug: 'freshwater', sourceSlug: 'freshwater' },
]

function loadSource(file) {
  const src = fs.readFileSync(file, 'utf8')
  const code = src
    .replace(/^import\s+(\w+)\s+from\s+['"]([^'"]+)['"]\s*$/gm, (_m, alias, spec) =>
      `const ${alias} = ${JSON.stringify(spec)}`,
    )
    .replace(/^export\s+const\s+/gm, 'const ')
    .replace(/^export\s+function\s+/gm, 'function ')
  const sandbox = {}
  vm.createContext(sandbox)
  vm.runInContext(`${code}\n;globalThis.__V = { PRODUCTS, CATEGORIES };`, sandbox, { filename: 'products.js' })
  return { ...sandbox.__V, raw: src }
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

const { PRODUCTS, CATEGORIES, raw } = loadSource(sourceFile)

const noteBySlug = new Map()
for (const m of raw.matchAll(/slug:\s*'([^']+)'[\s\S]{0,600}?\/\/ 表格原名：([^\n]+)/g)) {
  noteBySlug.set(m[1], m[2].trim())
}

const allRecords = PRODUCTS.map((p, i) => ({
  index: i + 1,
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
  keshiInName: /keshi/i.test(p.name || ''),
  southSeaInName: /south\s*sea|southern/i.test([p.name, p.slug, p.description, (p.details || []).join(' ')].join(' ')),
}))

// 确定口径：仅保留 4 类，且排除名称含 Keshi / South Sea 的商品
const keepSlugs = new Set(KEEP_CATEGORIES.map((c) => c.sourceSlug))
const excluded = allRecords.filter((r) => !keepSlugs.has(r.category) || r.keshiInName || r.southSeaInName)
const excludedSlugs = new Set(excluded.map((r) => r.slug))
const records = allRecords.filter((r) => keepSlugs.has(r.category) && !excludedSlugs.has(r.slug))

const byCategory = {}
for (const c of KEEP_CATEGORIES) byCategory[c.target] = records.filter((r) => r.category === c.sourceSlug).length

// 异常检查
const skuMap = new Map()
const slugMap = new Map()
const anomalies = []
for (const r of records) {
  if (r.supplierCode) skuMap.set(r.supplierCode, (skuMap.get(r.supplierCode) || 0) + 1)
  if (r.slug) slugMap.set(r.slug, (slugMap.get(r.slug) || 0) + 1)
  if (!r.slug) anomalies.push({ slug: r.slug, type: 'missing slug' })
  if (!r.name) anomalies.push({ slug: r.slug, type: 'missing name' })
  if (!r.category) anomalies.push({ slug: r.slug, type: 'missing category' })
  if (!r.supplierCode) anomalies.push({ slug: r.slug, type: 'missing SKU/supplierCode' })
  if (!r.description) anomalies.push({ slug: r.slug, type: 'missing description' })
  if (r.priceCents === null) anomalies.push({ slug: r.slug, type: 'missing/invalid price', value: r.priceRaw })
  if (!r.image) anomalies.push({ slug: r.slug, type: 'missing image path' })
}
for (const [v, n] of skuMap) if (n > 1) anomalies.push({ sku: v, type: 'duplicate SKU', count: n })
for (const [v, n] of slugMap) if (n > 1) anomalies.push({ slug: v, type: 'duplicate slug', count: n })

const allImagePaths = [...new Set(records.flatMap((r) => [r.image, ...r.gallery]).filter(Boolean))]
const missingImages = allImagePaths.filter((rel) => !fs.existsSync(path.join(imageRoot, rel)))
const placeholderImages = allImagePaths.filter((rel) => rel.startsWith('collection-'))
const priceSamples = records.filter((r) => r.priceCents !== null).slice(0, 8).map((r) => ({
  slug: r.slug, source: r.priceRaw, cents: r.priceCents, usd: (r.priceCents / 100).toFixed(2),
}))

const report = {
  generatedAt: new Date().toISOString(),
  mode: 'DRY RUN - no database connection, no writes',
  categoryPolicy: 'keep only Akoya / Tahitian / Australian White / Freshwater; exclude Keshi and South Sea',
  sourceFile: path.relative(root, sourceFile),
  sourceTotal: allRecords.length,
  sourceCategoryFieldValues: [...new Set(allRecords.map((r) => r.category))],
  sourceCategories: CATEGORIES.map((c) => ({ slug: c.slug, name: c.name, origin: c.origin })),
  excluded: {
    total: excluded.length,
    keshi: excluded.filter((r) => r.keshiInName).length,
    southSea: excluded.filter((r) => r.southSeaInName).length,
    slugs: excluded.map((r) => r.slug),
  },
  importTotal: records.length,
  byCategory,
  anomalies,
  unpriced: records.filter((r) => r.priceCents === null).map((r) => ({ slug: r.slug, value: r.priceRaw })),
  image: {
    totalUniquePaths: allImagePaths.length,
    missingFiles: missingImages,
    placeholderPaths: placeholderImages,
  },
  priceSamples,
  estimatedImport: {
    products: records.length,
    prices: records.filter((r) => r.priceCents !== null).length,
    productImages: allImagePaths.length,
    inventories: records.length,
  },
  // 来自只读数据库核对（2026-12-19 17:07），供正式导入前判断是否需要清理遗留数据
  databaseStateReadOnly: {
    note: 'read-only check at 2026-12-19 17:07; not written by this script',
    products: 103,
    keshiProducts: 25,
    orders: 0,
    orderItems: 0,
    keshiWithOrderReferences: 0,
    cleanupSafe: true,
  },
}

const L = []
L.push('# Vennus Jewelry P4 — 商品资料导入 DRY RUN 最终预检报告')
L.push('')
L.push(`> 生成时间：${report.generatedAt}`)
L.push('> 模式：**只读预检，未连接数据库，未写入任何数据**')
L.push('> 已确定口径：**仅保留 Akoya / Tahitian / Australian White / Freshwater；不要 Keshi、不要 South Sea**')
L.push('')
L.push('## 1. 商品总数与分类')
L.push('')
L.push(`- 源数据商品总数：**${report.sourceTotal}**`)
L.push(`- 排除商品：**${report.excluded.total}**（Keshi ${report.excluded.keshi} 款，South Sea ${report.excluded.southSea} 款）`)
L.push(`- **最终预计导入：${report.importTotal} 款**`)
L.push('')
L.push('| 保留分类 | 源 category | 数量 |')
L.push('| --- | --- | --- |')
for (const c of KEEP_CATEGORIES) L.push(`| ${c.target} | ${c.sourceSlug} | ${byCategory[c.target]} |`)
L.push(`| **合计** | — | **${report.importTotal}** |`)
L.push('')
L.push('## 2. 排除明细（Keshi / South Sea）')
L.push('')
L.push('- 源数据没有独立的 Keshi 或 South Sea 顶级分类；Keshi 是商品名称属性。按用户要求，名称含 Keshi 的商品不导入。')
L.push(`- 名称含 South Sea 的商品：${report.excluded.southSea} 款（源数据无此类商品）。`)
L.push('')
L.push('| 排除分类 | 数量 |')
L.push('| --- | --- |')
L.push(`| Keshi（名称含 keshi） | ${report.excluded.keshi} |`)
L.push(`| South Sea | ${report.excluded.southSea} |`)
L.push(`| **合计排除** | **${report.excluded.total}** |`)
L.push('')
L.push('<details><summary>被排除的 slug 列表</summary>')
L.push('')
for (const s of report.excluded.slugs) L.push(`- ${s}`)
L.push('')
L.push('</details>')
L.push('')
L.push('## 3. 异常数据（最终导入范围内）')
L.push('')
L.push(`- 异常条目总数：**${anomalies.length}**`)
L.push('')
L.push('| 对象 | 类型 | 值 |')
L.push('| --- | --- | --- |')
for (const a of anomalies) L.push(`| ${a.slug || a.sku || '-'} | ${a.type} | ${a.value ?? a.count ?? '-'} |`)
L.push('')
L.push(`- 缺失价格：${report.unpriced.map((u) => `${u.slug} (${u.value})`).join('、') || '无'}`)
L.push(`- 重复 SKU：${anomalies.filter((a) => a.type === 'duplicate SKU').length}；重复 slug：${anomalies.filter((a) => a.type === 'duplicate slug').length}`)
L.push('')
L.push('## 4. 图片路径检查')
L.push('')
L.push(`- 唯一图片路径：**${report.image.totalUniquePaths}**`)
L.push(`- 路径不存在：**${report.image.missingFiles.length}**`)
L.push(`- 分类占位图：${report.image.placeholderPaths.join(', ') || '无'}`)
L.push('')
L.push('## 5. 价格转换校验')
L.push('')
L.push('规则：`$366` → `36600` 分（USD 整数最小货币单位）')
L.push('')
L.push('| slug | 源值 | 分 | 美元 |')
L.push('| --- | --- | --- | --- |')
for (const s of priceSamples) L.push(`| ${s.slug} | ${s.source} | ${s.cents} | ${s.usd} |`)
L.push('')
L.push('## 6. 预计导入数量')
L.push('')
L.push(`- 商品：**${report.estimatedImport.products}**`)
L.push(`- 价格：**${report.estimatedImport.prices}**`)
L.push(`- 图片记录：**${report.estimatedImport.productImages}**`)
L.push(`- 库存记录：**${report.estimatedImport.inventories}**`)
L.push('')
L.push('## 7. 数据库现状（只读核对）')
L.push('')
L.push(`- 现有商品：${report.databaseStateReadOnly.products}（上一轮导入遗留）`)
L.push(`- 其中 Keshi 商品：${report.databaseStateReadOnly.keshiProducts}`)
L.push(`- 订单：${report.databaseStateReadOnly.orders}；订单明细：${report.databaseStateReadOnly.orderItems}；Keshi 商品订单引用：${report.databaseStateReadOnly.keshiWithOrderReferences}`)
L.push(`- 结论：无订单关联，正式导入前清理遗留 Keshi 商品是安全的。`)
L.push('')
L.push('> 正式导入须用户确认后执行；导入脚本以 slug 幂等，重复运行不会产生重复商品，也不会覆盖后台已修改的库存与上下架状态。')
L.push('')

fs.writeFileSync(jsonFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
fs.writeFileSync(mdFile, L.join('\n'), 'utf8')

console.log('=== P4 DRY RUN final preflight (Keshi/South Sea excluded, read-only, no DB) ===')
console.log(`source=${report.sourceTotal} excluded=${report.excluded.total} (keshi=${report.excluded.keshi}, southSea=${report.excluded.southSea})`)
console.log(`import=${report.importTotal} byCategory=${JSON.stringify(byCategory)}`)
console.log(`estimate=${JSON.stringify(report.estimatedImport)}`)
console.log(`anomalies=${anomalies.length} missingImages=${missingImages.length} placeholders=${placeholderImages.length}`)
console.log(`report: ${path.relative(root, mdFile)}`)
console.log(`json:   ${path.relative(root, jsonFile)}`)
console.log('NO DATABASE WRITE PERFORMED')
