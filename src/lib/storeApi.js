/**
 * P5 — 消费者前台数据层
 *
 * 默认从现有 NestJS API 读取 PostgreSQL 商品数据；products.js 完整保留，
 * 仅在 VITE_USE_LOCAL_PRODUCTS=1 时作为回退数据源（同样执行 DRAFT/排除口径过滤）。
 * 所有图片仍来自本地 src/assets/images，仅把数据库里的相对路径解析为 Vite 资源 URL。
 */
import { CATEGORIES, PRODUCTS } from '../data/products'

// P13.3：正式同源部署默认走相对路径 /api（React 与 NestJS 由同一 Render Web Service 提供）。
// 仅在显式设置 VITE_API_BASE_URL 时才覆盖（例如 GitHub Pages 独立预览环境）。
// 不再默认指向 localhost / 127.0.0.1，避免线上 bundle 固定写死本地地址。
const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')
const USE_LOCAL = ['1', 'true', 'yes'].includes(
  String(import.meta.env.VITE_USE_LOCAL_PRODUCTS || '').toLowerCase(),
)

const KEEP_CATEGORY_SLUGS = new Set(['akoya', 'tahitian', 'aobai', 'freshwater'])
const isExcludedSourceProduct = (product) =>
  !KEEP_CATEGORY_SLUGS.has(product.category) ||
  /keshi/i.test(product.name || '') ||
  /south\s*sea|southern/i.test(
    [product.name, product.slug, product.description, ...(product.details || [])].join(' '),
  )

// P13.5-A：商品静态图全部来自 products.js 的 WebP 引用；
// 后台上传图走 /api/uploads/...，不依赖此表。收窄为 WebP 可避免把未使用的 PNG 打进产物。
const imageModules = import.meta.glob('/src/assets/images/**/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
})
const imageByPath = new Map(
  Object.entries(imageModules).map(([key, url]) => [
    key.replace(/^\/src\/assets\/images\//, ''),
    url,
  ]),
)

const missingImageWarnings = new Set()

function warnMissingImage(path) {
  if (missingImageWarnings.has(path)) return
  missingImageWarnings.add(path)
  // 每个缺失路径只告警一次：图片缺失必须可见，不能被静默折叠成空白。
  console.warn(`[storeApi] 未找到商品图片资源：${path}`)
}

export function resolveImageUrl(path) {
  if (!path) return ''
  if (/^(https?:|data:)/.test(path)) return path
  if (path.startsWith('/uploads/')) return `${API_BASE}${path}`
  const clean = path.replace(/^\.?\/?(?:src\/)?assets\/images\//, '').replace(/\?.*$/, '')
  if (imageByPath.has(clean)) return imageByPath.get(clean)
  const match = [...imageByPath.keys()].find((key) => key.endsWith(`/${clean}`))
  if (match) return imageByPath.get(match)
  warnMissingImage(path)
  return ''
}

const CATEGORY_PRESENTATION = new Map(CATEGORIES.map((category) => [category.slug, category]))

function toCategory(row) {
  const presentation = CATEGORY_PRESENTATION.get(row.slug) || {}
  return {
    ...presentation,
    slug: row.slug,
    name: row.name,
    sortOrder: row.sortOrder ?? 0,
  }
}

function formatPrice(amount) {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return '—'
  const dollars = Number(amount) / 100
  return `$${dollars.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
}

function toProduct(row) {
  const images = (row.images || [])
    .slice()
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .map((image) => resolveImageUrl(image.imageUrl))
    .filter(Boolean)
  const priceRow = (row.prices || []).find((price) => price.currency === 'USD') || row.prices?.[0]
  const amount = priceRow ? Number(priceRow.amount) : null
  const attributes = row.attributes || {}

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description || '',
    category: row.category?.slug || '',
    categoryName: row.category?.name || '',
    productType: attributes.productType || null,
    tag: attributes.tag || '',
    details: Array.isArray(attributes.details) ? attributes.details : [],
    supplierCode: row.supplierCode || row.sku || '',
    sku: row.sku || '',
    image: images[0] || '',
    gallery: images.length ? images : [],
    price: amount === null ? '—' : formatPrice(amount),
    priceCents: amount,
    status: row.status,
    inventory: row.inventory || null,
  }
}

function parseLocalPriceCents(value) {
  if (typeof value !== 'string') return null
  const match = value.replace(/,/g, '').match(/\d+(?:\.\d+)?/)
  return match ? Math.round(Number(match[0]) * 100) : null
}

function toLocalProduct(product) {
  return {
    id: product.slug,
    slug: product.slug,
    name: product.name,
    description: product.description || '',
    category: product.category,
    categoryName: CATEGORY_PRESENTATION.get(product.category)?.name || product.category,
    productType: product.productType || null,
    tag: product.tag || '',
    details: Array.isArray(product.details) ? product.details : [],
    supplierCode: product.supplierCode || '',
    sku: product.supplierCode || '',
    image: product.image || '',
    gallery: product.gallery?.length ? product.gallery : product.image ? [product.image] : [],
    price: product.price || '—',
    // 静态回退也提供分值，避免价格排序在本地/Pages 环境退化为原顺序。
    priceCents: parseLocalPriceCents(product.price),
    status: 'ACTIVE',
    inventory: null,
  }
}

async function fetchJson(path, signal, init = {}) {
  const hasBody = init.body !== undefined
  const response = await fetch(`${API_BASE}${path}`, {
    signal,
    ...init,
    headers: {
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  })
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`Store API ${response.status}: ${detail || response.statusText}`)
  }
  return response.json()
}

function applyLocalFilters(rows, params) {
  let result = rows
  if (params.category) result = result.filter((p) => p.category === params.category)
  if (params.productType) result = result.filter((p) => p.productType === params.productType)
  if (params.search) {
    const q = params.search.toLowerCase()
    result = result.filter((p) =>
      [p.name, p.slug, p.supplierCode, p.sku].some((value) => String(value || '').toLowerCase().includes(q)),
    )
  }
  const price = (p) => (p.priceCents === null ? Number.MAX_SAFE_INTEGER : p.priceCents)
  const sorted = [...result]
  if (params.sort === 'name-asc') sorted.sort((a, b) => a.name.localeCompare(b.name))
  if (params.sort === 'name-desc') sorted.sort((a, b) => b.name.localeCompare(a.name))
  if (params.sort === 'price-asc') sorted.sort((a, b) => price(a) - price(b))
  if (params.sort === 'price-desc') sorted.sort((a, b) => price(b) - price(a))
  return sorted.slice(params.skip || 0, (params.skip || 0) + (params.take || 100))
}

function localProducts() {
  return PRODUCTS.filter((product) => !isExcludedSourceProduct(product) && product.price !== '—').map(
    toLocalProduct,
  )
}

export async function getCategories({ signal } = {}) {
  if (USE_LOCAL) return localCategories()
  const rows = await fetchJson('/categories', signal)
  return rows
    .filter((row) => KEEP_CATEGORY_SLUGS.has(row.slug))
    .map(toCategory)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
}

function localCategories() {
  return CATEGORIES.filter((category) => KEEP_CATEGORY_SLUGS.has(category.slug)).map((category) =>
    toCategory({ slug: category.slug, name: category.name, sortOrder: 0 }),
  )
}

export async function getProducts(params = {}, { signal } = {}) {
  if (USE_LOCAL) return applyLocalFilters(localProducts(), params)
  const query = new URLSearchParams()
  if (params.category) query.set('category', params.category)
  if (params.productType) query.set('productType', params.productType)
  if (params.search) query.set('search', params.search)
  if (params.sort) query.set('sort', params.sort)
  query.set('take', String(params.take || 100))
  query.set('skip', String(params.skip || 0))
  const rows = await fetchJson(`/products?${query.toString()}`, signal)
  return rows.map(toProduct)
}

export async function getProductBySlug(slug, { signal } = {}) {
  if (!slug) return null
  if (USE_LOCAL) return localProducts().find((product) => product.slug === slug) || null
  try {
    const row = await fetchJson(`/products/${encodeURIComponent(slug)}`, signal)
    // 双保险：即使后端配置变化，DRAFT 也绝不进入消费者前台
    if (row.status !== 'ACTIVE') return null
    return toProduct(row)
  } catch (error) {
    if (error?.message?.includes('404')) return null
    throw error
  }
}

/**
 * P6 — 真实下单：只提交商品标识与数量以及客户填写的联系/地址信息。
 * 绝不提交价格、小计、运费或总额；这些一律由服务端重新核算。
 */
export function submitOrder(payload, { signal } = {}) {
  return fetchJson('/orders', signal, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function getOrderConfirmation(token, { signal } = {}) {
  if (!token) return Promise.reject(new Error('Missing order confirmation token'))
  return fetchJson(`/orders/confirmation/${encodeURIComponent(token)}`, signal)
}

/**
 * P8 — Stripe Checkout：只提交下单时服务端返回的 token；金额与币种一律由服务端订单决定。
 */
export function createStripeCheckout(token, { signal } = {}) {
  if (!token) return Promise.reject(new Error('Missing order confirmation token'))
  return fetchJson('/stripe/checkout', signal, {
    method: 'POST',
    body: JSON.stringify({ token }),
  })
}

export function getStripeCheckoutStatus(token, { signal } = {}) {
  if (!token) return Promise.reject(new Error('Missing order confirmation token'))
  return fetchJson(`/stripe/checkout/${encodeURIComponent(token)}`, signal)
}

/**
 * P7 订单查询：必须同时提供订单号与下单邮箱。
 * 只读取服务端公开状态；不提交任何付款截图或 PayPal 凭据。
 */
export function lookupOrder(orderNumber, email, { signal } = {}) {
  return fetchJson('/orders/lookup', signal, {
    method: 'POST',
    body: JSON.stringify({ orderNumber, email }),
  })
}

export { USE_LOCAL, API_BASE }
