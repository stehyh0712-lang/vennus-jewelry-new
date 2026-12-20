// 与消费者 API 保持一致：本地页面用 127.0.0.1 访问时，refresh cookie 才能随请求发送。
const DEFAULT_API_BASE =
  typeof window !== 'undefined' && window.location.hostname === '127.0.0.1'
    ? 'http://127.0.0.1:3000/api'
    : 'http://localhost:3000/api'
const API_BASE = (import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE).replace(/\/$/, '')
const ADMIN_CLIENT_HEADER = 'X-Admin-Client'
const ADMIN_CLIENT_VALUE = 'vennus-admin'

let accessToken = null
let refreshPromise = null

export class AdminApiError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'AdminApiError'
    this.status = status
  }
}

export function setAccessToken(token) {
  accessToken = token || null
}

export function getAccessToken() {
  return accessToken
}

function clearAccessToken() {
  accessToken = null
}

async function readError(response) {
  try {
    const data = await response.json()
    return data?.message || data?.error || `Request failed (${response.status})`
  } catch {
    return `Request failed (${response.status})`
  }
}

async function refreshAccessToken() {
  if (!refreshPromise) {
    refreshPromise = fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { [ADMIN_CLIENT_HEADER]: ADMIN_CLIENT_VALUE },
    })
      .then(async (response) => {
        if (!response.ok) throw new AdminApiError(await readError(response), response.status)
        const data = await response.json()
        setAccessToken(data.accessToken)
        return data
      })
      .finally(() => {
        refreshPromise = null
      })
  }
  return refreshPromise
}

export async function apiFetch(path, options = {}) {
  const { auth = true, retry = true, body, headers, ...rest } = options
  const requestHeaders = new Headers(headers || {})
  requestHeaders.set(ADMIN_CLIENT_HEADER, ADMIN_CLIENT_VALUE)

  if (body !== undefined && !(body instanceof FormData)) {
    requestHeaders.set('Content-Type', 'application/json')
  }
  if (auth && accessToken) {
    requestHeaders.set('Authorization', `Bearer ${accessToken}`)
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...rest,
    body: body instanceof FormData || typeof body === 'string' ? body : body ? JSON.stringify(body) : undefined,
    headers: requestHeaders,
    credentials: 'include',
  })

  if (response.status === 401 && auth && retry) {
    await refreshAccessToken()
    return apiFetch(path, { ...options, retry: false })
  }

  if (!response.ok) {
    throw new AdminApiError(await readError(response), response.status)
  }

  if (response.status === 204) return null
  return response.json()
}

/** 下载文件（带管理员认证）：CSV 导出使用，避免明文 GET 链接越权。 */
async function downloadFile(path, filename) {
  const requestHeaders = new Headers()
  requestHeaders.set(ADMIN_CLIENT_HEADER, ADMIN_CLIENT_VALUE)
  if (accessToken) requestHeaders.set('Authorization', `Bearer ${accessToken}`)
  const response = await fetch(`${API_BASE}${path}`, {
    headers: requestHeaders,
    credentials: 'include',
  })
  if (response.status === 401) {
    await refreshAccessToken()
    return downloadFile(path, filename)
  }
  if (!response.ok) throw new AdminApiError(await readError(response), response.status)
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return true
}

export const adminApi = {
  async restoreSession() {
    return refreshAccessToken()
  },
  async login(email, password) {
    const data = await apiFetch('/auth/login', {
      method: 'POST',
      auth: false,
      body: { email, password },
    })
    setAccessToken(data.accessToken)
    return data
  },
  async logout() {
    try {
      await apiFetch('/auth/logout', { method: 'POST', auth: false })
    } finally {
      clearAccessToken()
    }
  },
  me: () => apiFetch('/auth/me'),
  listProducts: (params = '') => apiFetch(`/admin/products${params}`),
  countProducts: (params = '') => apiFetch(`/admin/products/meta/count${params}`),
  getProduct: (id) => apiFetch(`/admin/products/${id}`),
  createProduct: (body) => apiFetch('/admin/products', { method: 'POST', body }),
  updateProduct: (id, body) => apiFetch(`/admin/products/${id}`, { method: 'PATCH', body }),
  deleteProduct: (id) => apiFetch(`/admin/products/${id}`, { method: 'DELETE' }),
  checkSku: (sku, excludeId = '') =>
    apiFetch(`/admin/products/check-sku?sku=${encodeURIComponent(sku)}&excludeId=${encodeURIComponent(excludeId)}`),
  qualityReport: () => apiFetch('/admin/products/quality-report'),
  reorderProductImages: (id, images) =>
    apiFetch(`/admin/products/${id}/images/reorder`, { method: 'PATCH', body: { images } }),
  listCategories: () => apiFetch('/admin/categories'),
  updateCategory: (id, body) => apiFetch(`/admin/categories/${id}`, { method: 'PATCH', body }),
  listInventory: (params = '') => apiFetch(`/admin/inventory${params}`),
  listAdjustments: (params = '') => apiFetch(`/admin/inventory/adjustments${params}`),
  listStockMovements: (params = '') => apiFetch(`/admin/inventory/movements${params}`),
  inventoryConsistency: () => apiFetch('/admin/inventory/consistency'),
  adjustInventory: (productId, body) =>
    apiFetch(`/admin/inventory/${productId}`, { method: 'PATCH', body }),
  auditLogs: (params = '') => apiFetch(`/admin/audit/logs${params}`),
  auditActions: () => apiFetch('/admin/audit/actions'),
  statsOverview: () => apiFetch('/admin/stats/overview'),
  listOrders: (params = '') => apiFetch(`/admin/orders${params}`),
  countOrders: (params = '') => apiFetch(`/admin/orders/count${params}`),
  getOrder: (id, params = '') => apiFetch(`/admin/orders/${id}${params}`),
  exportOrders: (params = '') => downloadFile(`/admin/orders/export.csv${params}`, 'vennus-orders.csv'),
  updateFulfillment: (id, fulfillmentStatus) =>
    apiFetch(`/admin/orders/${id}/fulfillment`, {
      method: 'PATCH',
      body: { fulfillmentStatus },
    }),
  updateOrderNotes: (id, notes) =>
    apiFetch(`/admin/orders/${id}/notes`, { method: 'PATCH', body: { notes } }),
  // P8 — Stripe Checkout 自动收款（只读）
  listStripePayments: (params = '') => apiFetch(`/admin/stripe/payments${params}`),
  stripeFinance: () => apiFetch('/admin/stripe/finance'),
  // P7 — PayPal Personal Invoice 人工收款（保留兼容，不再作为主收款流程）
  paymentPendingOrders: (params = '') => apiFetch(`/admin/payments/pending${params}`),
  paymentFinance: () => apiFetch('/admin/payments/finance'),
  listPayments: (params = '') => apiFetch(`/admin/payments${params}`),
  getPayment: (id) => apiFetch(`/admin/payments/${id}`),
  getPaymentByOrder: (orderId) => apiFetch(`/admin/payments/order/${orderId}`),
  attachInvoice: (orderId, body) =>
    apiFetch(`/admin/payments/order/${orderId}/invoice`, { method: 'POST', body }),
  updateInvoice: (id, body) => apiFetch(`/admin/payments/${id}/invoice`, { method: 'PATCH', body }),
  confirmPayment: (id, body) => apiFetch(`/admin/payments/${id}/confirm`, { method: 'POST', body }),
  correctTransactionId: (id, body) =>
    apiFetch(`/admin/payments/${id}/transaction-id`, { method: 'PATCH', body }),
  markPaymentMismatch: (id, reason) =>
    apiFetch(`/admin/payments/${id}/mismatch`, { method: 'PATCH', body: { reason } }),
  recordRefund: (id, body) => apiFetch(`/admin/payments/${id}/refund`, { method: 'POST', body }),
  updatePaymentNote: (id, internalNote) =>
    apiFetch(`/admin/payments/${id}/note`, { method: 'PATCH', body: { internalNote } }),
  expireUnpaidOrders: () => apiFetch('/admin/payments/expire-unpaid', { method: 'POST', body: {} }),
  listCustomers: (params = '') => apiFetch(`/admin/customers${params}`),
  getCustomer: (id, params = '') => apiFetch(`/admin/customers/${id}${params}`),
  updateCustomer: (id, body) => apiFetch(`/admin/customers/${id}`, { method: 'PATCH', body }),
  exportCustomers: (params = '') => downloadFile(`/admin/customers/export.csv${params}`, 'vennus-customers.csv'),
  uploadProductImage: (productId, file) => {
    const form = new FormData()
    form.append('file', file)
    return apiFetch(`/admin/products/${productId}/images/upload`, {
      method: 'POST',
      body: form,
    })
  },
  deleteProductImage: (productId, imageId) =>
    apiFetch(`/admin/products/${productId}/images/${imageId}`, { method: 'DELETE' }),
}

export function imageUrl(path) {
  if (!path) return ''
  if (/^https?:\/\//.test(path)) return path
  return `${API_BASE}${path}`
}
