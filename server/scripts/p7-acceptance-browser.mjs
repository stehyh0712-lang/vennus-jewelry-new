import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'

/**
 * P7 最终业务验收：真实浏览器从前台完整下单 → 后台人工关联 Invoice → 前台查询。
 * 全部使用模拟邮箱与本地 PayPal 链接格式，不访问 PayPal，不确认付款，不产生真实扣款。
 */
const __dirname = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(__dirname, '../..')
const shotDir = resolve(root, 'docs/p7-acceptance-screenshots')
mkdirSync(shotDir, { recursive: true })

const API = 'http://127.0.0.1:3000/api'
const FRONT = 'http://127.0.0.1:5173/vennus-jewelry-new'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  if (!ok) throw new Error(`FAILED: ${name} ${detail}`)
}

async function api(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Admin-Client': 'vennus-admin',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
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
  let id = 0
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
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
  return { send, close: () => ws.close() }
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
  await evaluate(`for (let i=0;i<120;i++){ if (document.readyState === 'complete') return true; await new Promise(r=>setTimeout(r,100)); } return false`)
  await evaluate(`await new Promise(r=>setTimeout(r,400)); return true`)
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

async function setLabel(labelText, value) {
  return evaluate(`
    const label = [...document.querySelectorAll('label')].find(l => l.innerText.toLowerCase().includes(${JSON.stringify(labelText).toLowerCase()}));
    if (!label) throw new Error('missing label ${labelText}');
    const el = label.querySelector('input, select, textarea');
    if (!el) throw new Error('missing control for ${labelText}');
    const setter = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  `)
}

async function clickText(text, selector = 'button') {
  return evaluate(`
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(n => n.innerText.trim().toLowerCase() === ${JSON.stringify(text).toLowerCase()});
    if (!el) throw new Error('missing control with text ${text}');
    el.click(); return true;
  `)
}

async function waitText(text, timeoutMs = 12000) {
  return evaluate(`
    for (let i=0;i<${Math.ceil(timeoutMs / 200)};i++) {
      if (document.body.innerText.toLowerCase().includes(${JSON.stringify(text).toLowerCase()})) return true;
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
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile })
}

const prisma = new PrismaClient()
let orderId = null
let paymentId = null
let customerId = null

try {
  // 只读选择本地模拟下单商品
  const product = await prisma.product.findFirst({
    where: {
      status: 'ACTIVE',
      prices: { some: { currency: 'USD', amount: { gt: 0 } } },
      inventory: { availableQuantity: { gte: 1 } },
    },
    select: { id: true, slug: true, name: true, prices: { where: { currency: 'USD' }, take: 1 } },
  })
  if (!product) throw new Error('No active product with USD price and stock')
  const expectedAmount = product.prices[0].amount
  const email = `p7.accept.browser.${Date.now()}@example.com`
  const invoiceNumber = `INV-ACCUI-${Date.now()}`
  const invoiceUrl = `https://www.paypal.com/invoice/payerView/details/${invoiceNumber}`

  // --- 1. 前台完整下单 ----------------------------------------------------
  await viewport(1440, 900)
  await goto('/shop')
  await evaluate(`
    localStorage.removeItem('vennus-cart-v1');
    return true;
  `)
  await goto(`/shop/${product.slug}`)
  check('product detail renders', await waitText('Add to Bag'))
  await clickText('Add to Bag')
  check('cart drawer opens after add to bag', await waitText('Continue to checkout'))
  await evaluate(`
    const link = [...document.querySelectorAll('a')].find(a => a.innerText.toLowerCase().includes('continue to checkout'));
    if (!link) throw new Error('missing checkout link');
    link.click(); return true;
  `)
  check('checkout page renders', await waitText('Complete your order'))

  await setInput('#fullName', 'P7 Acceptance Buyer')
  await setInput('#email', email)
  await setInput('#phone', '+10000000000')
  await setInput('#addressLine1', '1 Queen St')
  await setInput('#city', 'Toronto')
  await setInput('#province', 'ON')
  await setInput('#postalCode', 'M5H2N2')
  await setInput('#countryCode', 'CA')
  await clickText('Place order')
  check('order confirmation renders', await waitText('Thank you for your order'))
  const confirmationUrl = await evaluate('return location.href')
  const orderNumber = await evaluate(`
    const el = document.querySelector('.confirmation__head h2');
    return el ? el.innerText.trim() : '';
  `)
  check('confirmation shows order number', Boolean(orderNumber), orderNumber)
  check('confirmation shows awaiting payment', await waitText('Awaiting payment'))
  check('confirmation shows no fake success', await evaluate(`
    return !document.body.innerText.includes('Payment successful');
  `))
  check('confirmation hides invoice link before admin action', await evaluate(`
    return !document.querySelector('a[href*="paypal.com/invoice"]');
  `))
  await screenshot('checkout-confirmation-desktop.png')

  const storedOrder = await prisma.order.findFirstOrThrow({ where: { orderNumber } })
  orderId = storedOrder.id
  check('server recalculated order amount', storedOrder.totalAmount === expectedAmount, `${storedOrder.totalAmount} vs ${expectedAmount}`)
  check('order currency is USD', storedOrder.currency === 'USD')
  check('order customer email matches checkout', storedOrder.shippingEmail === email)
  check('order customer name snapshot matches checkout', storedOrder.shippingFirstName === 'P7 Acceptance' && storedOrder.shippingLastName === 'Buyer')
  check('order remains pending payment', storedOrder.paymentStatus === 'PENDING')
  check('order has payment deadline', Boolean(storedOrder.paymentDueAt))
  const customer = await prisma.customer.findUniqueOrThrow({ where: { id: storedOrder.customerId } })
  customerId = customer.id
  check('customer record uses simulated email', customer.email === email)

  // --- 2. 后台人工关联 Invoice --------------------------------------------
  await goto('/admin/login')
  if (await waitText('Private access', 3000)) {
    await setInput('input[type="email"]', process.env.ADMIN_EMAIL)
    await setInput('input[type="password"]', process.env.ADMIN_PASSWORD)
    await clickText('Sign in')
  }
  check('admin console accessible', await waitText('Jewelry Operations'))
  await goto('/admin/payments')
  check('payments console renders', await waitText('MANUAL SETTLEMENT'))
  const linkInvoiceOpened = await evaluate(`
    const row = [...document.querySelectorAll('table tbody tr')].find(r => r.innerText.includes(${JSON.stringify(orderNumber)}));
    if (!row) return false;
    const btn = [...row.querySelectorAll('button')].find(b => b.innerText.includes('Link invoice'));
    if (!btn) return false;
    btn.click(); return true;
  `)
  check('admin can open invoice link form for the pending order', linkInvoiceOpened)
  check('invoice form renders', await waitText('Link PayPal invoice'))
  await setLabel('Invoice number', invoiceNumber)
  await setLabel('PayPal invoice URL', invoiceUrl)
  await setLabel('Invoice currency', 'USD')
  await evaluate(`
    const form = document.querySelector('.admin-modal form');
    if (!form) throw new Error('missing invoice form');
    form.requestSubmit(); return true;
  `)
  await waitText('Invoice no.:')
  check('invoice linked by admin', await evaluate(`
    return document.body.innerText.includes(${JSON.stringify(invoiceNumber)});
  `), invoiceNumber)
  const payment = await prisma.payment.findFirstOrThrow({ where: { orderId } })
  paymentId = payment.id
  check('invoice number stored once', payment.invoiceNumber === invoiceNumber)
  check('invoice URL stored exactly', payment.invoiceUrl === invoiceUrl)
  check('invoice starts as CREATED', payment.invoiceStatus === 'CREATED')
  check('payment not confirmed by invoice creation', payment.paymentStatus === 'PENDING')

  // CREATED 状态不得向客户展示链接
  await goto(confirmationUrl.replace(FRONT, ''))
  check('confirmation reloads with CREATED status', await waitText('Invoice created'))
  check('confirmation hides link while invoice is CREATED', await evaluate(`
    return !document.querySelector('a[href*="paypal.com/invoice"]');
  `))

  // 回到后台标记 SENT
  await goto('/admin/payments')
  const detailOpened = await evaluate(`
    const row = [...document.querySelectorAll('table tbody tr')].find(r => r.innerText.includes(${JSON.stringify(orderNumber)}));
    if (!row) return false;
    row.querySelector('button')?.click(); return true;
  `)
  check('admin can open linked payment detail', detailOpened)
  check('verification panel renders', await waitText('VERIFY RECEIVED PAYMENT'))
  await clickText('Mark SENT')
  check('invoice marked SENT by admin', await waitText('Invoice marked SENT'))
  await screenshot('invoice-sent-admin-desktop.png')

  // --- 3. 前台确认页与订单查询 ------------------------------------------
  await goto(confirmationUrl.replace(FRONT, ''))
  check('confirmation shows invoice sent status', await waitText('Invoice sent'))
  check('confirmation shows PayPal link only after SENT', await evaluate(`
    const a = document.querySelector('a[href*="paypal.com/invoice"]');
    return Boolean(a && a.href.includes(${JSON.stringify(invoiceNumber)}));
  `))
  check('confirmation contains PayPal processing explanation', await waitText('Payment is processed by PayPal'))

  await goto('/order-lookup')
  await setInput('#lookup-order', orderNumber)
  await setInput('#lookup-email', email)
  await clickText('Look up order')
  check('order lookup returns sent status', await waitText('Invoice sent'))
  check('order lookup shows invoice link', await evaluate(`
    return Boolean(document.querySelector('a[href*="paypal.com/invoice"]'));
  `))
  check('order lookup does not expose confirmation token', await evaluate(`
    return !document.body.innerText.includes('confirmationToken');
  `))
  await screenshot('order-lookup-desktop.png')

  // --- 4. 手机端界面 ------------------------------------------------------
  await viewport(390, 844, true)
  await goto(confirmationUrl.replace(FRONT, ''))
  check('mobile confirmation renders', await waitText('Thank you for your order'))
  check('mobile confirmation has no horizontal overflow', await evaluate(`
    return document.documentElement.scrollWidth <= window.innerWidth + 1;
  `))
  await screenshot('order-confirmation-mobile.png')
  await goto('/order-lookup')
  check('mobile lookup renders', await waitText('Track your order'))
  check('mobile lookup has no horizontal overflow', await evaluate(`
    return document.documentElement.scrollWidth <= window.innerWidth + 1;
  `))
  await screenshot('order-lookup-mobile.png')
  await goto('/admin/payments')
  check('mobile admin payments renders', await waitText('Payments'))
  check('mobile admin has no horizontal overflow', await evaluate(`
    return document.documentElement.scrollWidth <= window.innerWidth + 1;
  `))
  await screenshot('payments-mobile.png')

  writeFileSync(resolve(shotDir, 'results.json'), JSON.stringify(results, null, 2))
  console.log(JSON.stringify({ passed: results.length, results }, null, 2))
} finally {
  // 清理本地模拟订单，不触碰其他数据
  if (orderId) {
    const admin = await api('/auth/login', {
      method: 'POST',
      body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
    }).catch(() => null)
    if (admin?.accessToken) {
      await api(`/admin/orders/${orderId}/fulfillment`, {
        method: 'PATCH',
        token: admin.accessToken,
        body: { fulfillmentStatus: 'CANCELLED' },
      }).catch(() => undefined)
    }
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
