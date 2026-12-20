import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'

/**
 * P7 UI 验收：真实 Edge（CDP 9222）+ 本地 dev API。
 * 只创建一笔带 fake@example.com 的 LIVE 订单用于界面测试，结束后清理该订单与关联记录。
 * 不访问 PayPal、不确认付款、不伪造交易。
 */
const __dirname = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(__dirname, '../..')
const shotDir = resolve(root, 'docs/p7-screenshots')
mkdirSync(shotDir, { recursive: true })

const API = 'http://127.0.0.1:3000/api'
const FRONT = 'http://127.0.0.1:5173/vennus-jewelry-new'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  if (!ok) throw new Error(`FAILED: ${name} ${detail}`)
}

async function api(path, { method = 'GET', token, body, headers = {} } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status}: ${text}`)
  return data
}

async function connectCdp() {
  const targets = await fetch('http://127.0.0.1:9222/json/list').then((r) => r.json())
  const page = targets.find((item) => item.type === 'page')
  if (!page) throw new Error('No CDP page target')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolvePromise, reject) => {
    ws.onopen = resolvePromise
    ws.onerror = reject
  })
  const pending = new Map()
  const consoleEvents = []
  const networkEvents = []
  const lookupRequestIds = new Set()
  let id = 0
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.method === 'Network.requestWillBeSent' && message.params.request.url.includes('/orders/lookup')) {
      lookupRequestIds.add(message.params.requestId)
      networkEvents.push(`request ${message.params.requestId} ${message.params.request.method} ${message.params.request.url} ${message.params.request.postData || ''}`)
    }
    if (message.method === 'Network.responseReceived' && lookupRequestIds.has(message.params.requestId)) {
      const response = message.params.response
      networkEvents.push(`response ${message.params.requestId} ${response.status} ${JSON.stringify(response.headers)}`)
    }
    if ((message.method === 'Network.loadingFinished' || message.method === 'Network.loadingFailed') && lookupRequestIds.has(message.params.requestId)) {
      networkEvents.push(`${message.method} ${message.params.requestId} ${message.params.errorText || ''}`)
    }
    if (message.method === 'Runtime.consoleAPICalled') {
      consoleEvents.push(`console.${message.params.type}: ${message.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`)
    }
    if (message.method === 'Runtime.exceptionThrown') {
      consoleEvents.push(`exception: ${message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text}`)
    }
    if (message.id && pending.has(message.id)) {
      const { resolvePromise, reject } = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) reject(new Error(message.error.message))
      else resolvePromise(message.result)
    }
  }
  const send = (method, params = {}) =>
    new Promise((resolvePromise, reject) => {
      const messageId = ++id
      pending.set(messageId, { resolvePromise, reject })
      ws.send(JSON.stringify({ id: messageId, method, params }))
    })
  return { send, consoleEvents, networkEvents, close: () => ws.close() }
}

const cdp = await connectCdp()
const { send } = cdp
await send('Page.enable')
await send('Runtime.enable')
await send('Network.enable')

async function evaluate(expression) {
  const res = await send('Runtime.evaluate', {
    expression: `(async () => { ${expression} })()`,
    awaitPromise: true,
    returnByValue: true,
  })
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text)
  return res.result.value
}

async function goto(path) {
  await send('Page.navigate', { url: `${FRONT}${path}` })
  await evaluate(`for (let i=0;i<100;i++){ if (document.readyState === 'complete') return true; await new Promise(r=>setTimeout(r,100)); } return false`)
  await evaluate(`await new Promise(r=>setTimeout(r,500)); return true`)
}

async function setInput(selector, value) {
  return evaluate(`
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('missing element ${selector}');
    const setter = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  `)
}

async function click(selector) {
  return evaluate(`
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('missing element ${selector}');
    el.click(); return true;
  `)
}

async function waitText(text, timeoutMs = 10000) {
  return evaluate(`
    for (let i=0;i<${Math.ceil(timeoutMs / 200)};i++) {
      if (document.body.innerText.includes(${JSON.stringify(text)})) return true;
      await new Promise(r=>setTimeout(r,200));
    }
    return false;
  `)
}

async function screenshot(name) {
  const res = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  writeFileSync(resolve(shotDir, name), Buffer.from(res.data, 'base64'))
}

async function viewport(width, height, mobile = false) {
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile,
  })
}

const prisma = new PrismaClient()
let orderId = null
let paymentId = null
let customerId = null
let adminToken = null

try {
  // --- 本地模拟数据准备 -----------------------------------------------------
  const product = await prisma.product.findFirst({
    where: { status: 'ACTIVE', prices: { some: { currency: 'USD' } }, inventory: { availableQuantity: { gte: 1 } } },
    select: { id: true },
  })
  if (!product) throw new Error('No active product with USD price and stock')
  const email = `p7.browser.${Date.now()}@example.com`
  const order = await api('/orders', {
    method: 'POST',
    body: {
      currency: 'USD',
      email,
      fullName: 'P7 Browser Test',
      phone: '+10000000000',
      shippingAddress: { countryCode: 'CA', province: 'ON', city: 'Toronto', postalCode: 'M5H2N2', addressLine1: '1 Queen St' },
      items: [{ productId: product.id, quantity: 1 }],
    },
  })
  orderId = order.id

  const login = await api('/auth/login', {
    method: 'POST',
    headers: { 'x-admin-client': 'vennus-admin' },
    body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
  })
  adminToken = login.accessToken

  const invoiceNumber = `INV-P7UI-${Date.now()}`
  const payment = await api(`/admin/payments/order/${orderId}/invoice`, {
    method: 'POST',
    token: adminToken,
    body: {
      invoiceNumber,
      invoiceUrl: `https://www.paypal.com/invoice/payerView/details/${invoiceNumber}`,
      invoiceCurrency: 'USD',
    },
  })
  paymentId = payment.id
  await api(`/admin/payments/${paymentId}/invoice`, {
    method: 'PATCH',
    token: adminToken,
    body: { invoiceStatus: 'SENT' },
  })
  const customer = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { customerId: true } })
  customerId = customer.customerId

  // --- 消费者前台（桌面）----------------------------------------------------
  await viewport(1440, 900)
  await goto('/order-lookup')
  check('desktop lookup page renders', await waitText('Track your order'))
  await setInput('#lookup-order', order.orderNumber)
  await setInput('#lookup-email', email)
  await click('form button[type="submit"]')
  const desktopLookupOk = await waitText('Invoice sent')
  if (!desktopLookupOk) {
    const bodyText = await evaluate('return document.body.innerText.slice(0, 1200)')
    console.log('DEBUG desktop lookup body:', bodyText)
    console.log('DEBUG browser console:', cdp.consoleEvents.slice(-20))
    const fetchDebug = await evaluate(`
      return await fetch('http://127.0.0.1:3000/api/orders/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderNumber: ${JSON.stringify(order.orderNumber)}, email: ${JSON.stringify(email)} })
      }).then(async r => ({ status: r.status, text: (await r.text()).slice(0, 500) })).catch(e => ({ error: String(e) }))
    `)
    console.log('DEBUG direct browser fetch:', fetchDebug)
    console.log('DEBUG network events:', cdp.networkEvents.slice(-20))
  }
  check('desktop lookup returns invoice sent status', desktopLookupOk)
  const desktopInfo = await evaluate(`
    return {
      hasLink: Boolean(document.querySelector('a[href*="paypal.com/invoice"]')),
      noSuccess: !document.body.innerText.includes('Payment successful'),
      noOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1
    }
  `)
  check('desktop invoice link shown after SENT', desktopInfo.hasLink)
  check('desktop has no fake success page', desktopInfo.noSuccess)
  check('desktop layout has no horizontal overflow', desktopInfo.noOverflow)
  await screenshot('order-lookup-desktop.png')

  // --- 消费者前台（手机）----------------------------------------------------
  await viewport(390, 844, true)
  await goto('/order-lookup')
  check('mobile lookup page renders', await waitText('Track your order'))
  const mobileInfo = await evaluate(`
    return { noOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1 }
  `)
  check('mobile layout has no horizontal overflow', mobileInfo.noOverflow)
  await screenshot('order-lookup-mobile.png')

  // --- 后台支付管理（桌面）--------------------------------------------------
  await viewport(1440, 900)
  await goto('/admin/login')
  const loginVisible = await waitText('Private access', 3000)
  if (loginVisible) {
    check('admin login page renders', true)
    await setInput('input[type="email"]', process.env.ADMIN_EMAIL)
    await setInput('input[type="password"]', process.env.ADMIN_PASSWORD)
    await click('button[type="submit"]')
  } else {
    check('admin session restored from existing cookie', await waitText('Jewelry Operations'))
  }
  check('admin console is accessible', await waitText('Jewelry Operations'))
  await goto('/admin/payments')
  const paymentsOk = await waitText('MANUAL SETTLEMENT')
  if (!paymentsOk) {
    console.log('DEBUG payments body:', await evaluate('return document.body.innerText.slice(0, 1500)'))
    console.log('DEBUG payments console:', cdp.consoleEvents.slice(-15))
  }
  check('payments console renders', paymentsOk)
  const opened = await evaluate(`
    const rows = [...document.querySelectorAll('table tbody tr')];
    const row = rows.find(r => r.innerText.includes(${JSON.stringify(order.orderNumber)}));
    if (!row) return false;
    row.querySelector('button')?.click();
    return true;
  `)
  check('payment record can be opened from history', opened)
  check('payment verification panel renders', await waitText('VERIFY RECEIVED PAYMENT'))
  const adminInfo = await evaluate(`
    return {
      noOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
      hasAttestation: Boolean(document.querySelector('input[type="checkbox"]'))
    }
  `)
  check('admin requires manual verification checkbox', adminInfo.hasAttestation)
  check('desktop admin layout has no horizontal overflow', adminInfo.noOverflow)
  await screenshot('payments-desktop.png')

  // --- 后台支付管理（手机）--------------------------------------------------
  await viewport(390, 844, true)
  await goto('/admin/payments')
  check('mobile payments console renders', await waitText('Payments'))
  const adminMobile = await evaluate(`
    return { noOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1 }
  `)
  check('mobile admin layout has no horizontal overflow', adminMobile.noOverflow)
  await screenshot('payments-mobile.png')

  writeFileSync(resolve(shotDir, 'results.json'), JSON.stringify(results, null, 2))
  console.log(JSON.stringify({ passed: results.length, results }, null, 2))
} finally {
  // --- 清理本地模拟订单 -----------------------------------------------------
  if (orderId && adminToken) {
    try {
      await api(`/admin/orders/${orderId}/fulfillment`, {
        method: 'PATCH',
        token: adminToken,
        body: { fulfillmentStatus: 'CANCELLED' },
      })
    } catch {
      // 即使取消失败，也继续清理测试数据
    }
  }
  if (orderId) {
    await prisma.paymentEvent.deleteMany({ where: { payment: { orderId } } })
    await prisma.payment.deleteMany({ where: { orderId } })
    await prisma.orderStatusEvent.deleteMany({ where: { orderId } })
    await prisma.stockMovement.deleteMany({ where: { orderId } })
    await prisma.orderItem.deleteMany({ where: { orderId } })
    await prisma.adminAuditLog.deleteMany({ where: { OR: [{ resourceId: orderId }, ...(paymentId ? [{ resourceId: paymentId }] : [])] } })
    await prisma.order.deleteMany({ where: { id: orderId } })
  }
  if (customerId) await prisma.customer.deleteMany({ where: { id: customerId } })
  await prisma.$disconnect()
  cdp.close()
}
