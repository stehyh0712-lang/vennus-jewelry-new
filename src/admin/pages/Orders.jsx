import { useCallback, useEffect, useState } from 'react'
import { adminApi } from '../../lib/adminApi'

const PAYMENT_STATUSES = ['PENDING', 'PAID', 'FAILED', 'REFUNDED']
const FULFILLMENT_STATUSES = ['UNFULFILLED', 'PACKED', 'SHIPPED', 'DELIVERED', 'CANCELLED']
const ENVIRONMENTS = ['LIVE', 'TEST', 'ALL']

// 与服务端状态机一致；非法流转在后端也会被拒绝。
const NEXT_STATUSES = {
  UNFULFILLED: ['PACKED', 'SHIPPED', 'CANCELLED'],
  PACKED: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
}

// 后台统一展示的 6 态状态
const DISPLAY_STATUS_LABELS = {
  AWAITING_PAYMENT: 'Awaiting payment',
  PAID: 'Paid',
  PROCESSING: 'Processing',
  SHIPPED: 'Shipped',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
}

const displayLabel = (order) =>
  DISPLAY_STATUS_LABELS[order.displayStatus] || order.displayStatus || '—'

export default function Orders() {
  const [orders, setOrders] = useState([])
  const [search, setSearch] = useState('')
  const [paymentStatus, setPaymentStatus] = useState('')
  const [fulfillmentStatus, setFulfillmentStatus] = useState('')
  const [environment, setEnvironment] = useState('LIVE')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [minAmount, setMinAmount] = useState('')
  const [maxAmount, setMaxAmount] = useState('')
  const [noteDraft, setNoteDraft] = useState('')
  const [detail, setDetail] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const filterParams = useCallback(() => {
    const params = new URLSearchParams({ take: '100' })
    if (search) params.set('search', search)
    if (paymentStatus) params.set('paymentStatus', paymentStatus)
    if (fulfillmentStatus) params.set('fulfillmentStatus', fulfillmentStatus)
    if (dateFrom) params.set('dateFrom', dateFrom)
    if (dateTo) params.set('dateTo', dateTo)
    if (minAmount) params.set('minAmount', minAmount)
    if (maxAmount) params.set('maxAmount', maxAmount)
    params.set('environment', environment)
    return params
  }, [search, paymentStatus, fulfillmentStatus, dateFrom, dateTo, minAmount, maxAmount, environment])

  const load = useCallback(() => {
    adminApi.listOrders(`?${filterParams()}`)
      .then(setOrders)
      .catch((err) => setError(err.message))
  }, [filterParams])

  useEffect(() => { load() }, [load])

  const open = async (id) => {
    try {
      const order = await adminApi.getOrder(`${id}?environment=${environment}`)
      setDetail(order)
      setNoteDraft(order.notes || '')
      setError('')
    } catch (err) {
      setError(err.message)
    }
  }

  const updateFulfillment = async (status) => {
    if (!detail) return
    try {
      const updated = await adminApi.updateFulfillment(detail.id, status)
      setDetail(updated)
      setNotice('Fulfillment status updated.')
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const saveNotes = async () => {
    if (!detail) return
    try {
      const updated = await adminApi.updateOrderNotes(detail.id, noteDraft.trim() || null)
      setDetail(updated)
      setNotice('Order notes saved.')
    } catch (err) {
      setError(err.message)
    }
  }

  const exportCsv = async () => {
    try {
      await adminApi.exportOrders(`?${filterParams().toString()}`)
      setNotice('Orders CSV exported.')
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <span className="admin-eyebrow">Transactions</span>
          <h2>Orders</h2>
        </div>
        <button type="button" onClick={exportCsv}>Export CSV</button>
      </div>

      <div className="admin-filters">
        <input placeholder="Order number, email or product" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={environment} onChange={(e) => setEnvironment(e.target.value)}>
          {ENVIRONMENTS.map((item) => <option key={item} value={item}>{item} orders</option>)}
        </select>
        <select value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)}>
          <option value="">All payments</option>
          {PAYMENT_STATUSES.map((status) => <option key={status} value={status}>{status}</option>)}
        </select>
        <select value={fulfillmentStatus} onChange={(e) => setFulfillmentStatus(e.target.value)}>
          <option value="">All fulfillment</option>
          {FULFILLMENT_STATUSES.map((status) => <option key={status} value={status}>{status}</option>)}
        </select>
        <input type="date" aria-label="From date" title="From date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
        <input type="date" aria-label="To date" title="To date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        <input type="number" min="0" step="0.01" placeholder="Min $" value={minAmount} onChange={(e) => setMinAmount(e.target.value)} />
        <input type="number" min="0" step="0.01" placeholder="Max $" value={maxAmount} onChange={(e) => setMaxAmount(e.target.value)} />
      </div>
      {error && <div className="admin-error">{error}</div>}
      {notice && <div className="admin-notice">{notice}</div>}

      <div className="admin-panel">
        {orders.length === 0 ? (
          <p className="admin-muted">No orders match this filter.</p>
        ) : (
          <table className="admin-table">
            <thead>
              <tr><th>Order</th><th>Env</th><th>Customer</th><th>Ship to</th><th>Total</th><th>Status</th><th>Payment</th><th>Fulfillment</th><th>Created</th><th /></tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.id}>
                  <td>{order.orderNumber}</td>
                  <td><span className={`admin-tag ${order.environment === 'TEST' ? 'admin-tag--warn' : ''}`}>{order.environment}</span></td>
                  <td>{order.customer?.email || '—'}</td>
                  <td>{[order.shippingCity, order.shippingCountryCode].filter(Boolean).join(', ') || '—'}</td>
                  <td>{(order.totalAmount / 100).toFixed(2)} {order.currency}</td>
                  <td><span className="admin-tag">{displayLabel(order)}</span></td>
                  <td>{order.paymentStatus}</td>
                  <td>{order.fulfillmentStatus}</td>
                  <td>{new Date(order.createdAt).toLocaleString()}</td>
                  <td><button type="button" onClick={() => open(order.id)}>View</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {detail && (
        <div className="admin-panel admin-modal admin-modal-wide">
          <div className="admin-panel-head"><h3>{detail.orderNumber}</h3><button type="button" onClick={() => setDetail(null)}>Close</button></div>
          <div className="admin-detail-grid">
            <div>
              <span className="admin-eyebrow">Customer</span>
              <p>{detail.customer?.email || '—'}</p>
              <p>{[detail.customer?.firstName, detail.customer?.lastName].filter(Boolean).join(' ') || '—'}</p>
              <p>{detail.customer?.phone || '—'}</p>
            </div>
            <div>
              <span className="admin-eyebrow">Shipping address</span>
              <p>{[detail.shippingFirstName, detail.shippingLastName].filter(Boolean).join(' ') || '—'}</p>
              <p>{detail.shippingAddressLine1 || '—'}</p>
              {detail.shippingAddressLine2 && <p>{detail.shippingAddressLine2}</p>}
              <p>{[detail.shippingCity, detail.shippingProvince, detail.shippingPostalCode].filter(Boolean).join(', ') || '—'}</p>
              <p>{detail.shippingCountryCode || '—'}</p>
              <p>{detail.shippingPhone || detail.customer?.phone || '—'}</p>
            </div>
            <div>
              <span className="admin-eyebrow">Amounts</span>
              <p>Subtotal: {(detail.subtotal / 100).toFixed(2)} {detail.currency}</p>
              <p>Discount: {(detail.discountAmount / 100).toFixed(2)} {detail.currency}</p>
              <p>Shipping: {(detail.shippingFee / 100).toFixed(2)} {detail.currency}</p>
              <p>Tax: {(detail.taxAmount / 100).toFixed(2)} {detail.currency}</p>
              <p><strong>Total: {(detail.totalAmount / 100).toFixed(2)} {detail.currency}</strong></p>
              <small>Order total is not cash received until a verified payment is recorded.</small>
            </div>
            <div>
              <span className="admin-eyebrow">Status</span>
              <p><strong>{displayLabel(detail)}</strong></p>
              <p>Environment: {detail.environment}</p>
              <p>Payment: {detail.paymentStatus}</p>
              <p>Fulfillment: {detail.fulfillmentStatus}</p>
              {detail.inventoryRestoredAt && <p>Stock restored: {new Date(detail.inventoryRestoredAt).toLocaleString()}</p>}
              <small>Payment status can only be changed by verified payment processing.</small>
            </div>
          </div>

          <table className="admin-table">
            <thead><tr><th>Item</th><th>SKU</th><th>Qty</th><th>Unit</th><th>Line total</th></tr></thead>
            <tbody>
              {detail.items.map((item) => (
                <tr key={item.id}>
                  <td>{item.productNameSnapshot}</td>
                  <td>{item.skuSnapshot || '—'}</td>
                  <td>{item.quantity}</td>
                  <td>{(item.unitPrice / 100).toFixed(2)}</td>
                  <td>{(item.lineTotal / 100).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="admin-fulfillment-actions">
            <span>Update fulfillment</span>
            {(NEXT_STATUSES[detail.fulfillmentStatus] || []).map((status) => (
              <button key={status} type="button" onClick={() => updateFulfillment(status)}>
                {status}
              </button>
            ))}
            {(NEXT_STATUSES[detail.fulfillmentStatus] || []).length === 0 && (
              <span className="admin-muted">Final state — no further transitions.</span>
            )}
          </div>

          <div className="admin-panel-head"><h3>Status events</h3></div>
          {(detail.statusEvents || []).length === 0 ? (
            <p className="admin-muted">No status changes recorded.</p>
          ) : (
            <table className="admin-table">
              <thead><tr><th>Time</th><th>From</th><th>To</th><th>Operator</th></tr></thead>
              <tbody>
                {detail.statusEvents.map((event) => (
                  <tr key={event.id}>
                    <td>{new Date(event.createdAt).toLocaleString()}</td>
                    <td>{event.fromStatus}</td>
                    <td>{event.toStatus}</td>
                    <td>{event.operatorEmail || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div className="admin-panel-head"><h3>Stock movements</h3></div>
          {(detail.stockMovements || []).length === 0 ? (
            <p className="admin-muted">No stock movements recorded.</p>
          ) : (
            <table className="admin-table">
              <thead><tr><th>Time</th><th>Type</th><th>SKU</th><th>Change</th><th>Balance</th></tr></thead>
              <tbody>
                {detail.stockMovements.map((movement) => (
                  <tr key={movement.id}>
                    <td>{new Date(movement.createdAt).toLocaleString()}</td>
                    <td>{movement.type}</td>
                    <td>{movement.skuSnapshot || '—'}</td>
                    <td>{movement.delta > 0 ? '+' : ''}{movement.delta}</td>
                    <td>{movement.previousQuantity} → {movement.newQuantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div className="admin-panel-head"><h3>Internal notes</h3></div>
          <textarea
            rows="3"
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder="Private notes for the atelier — not visible to customers"
          />
          <div className="admin-modal-actions">
            <button type="button" className="admin-primary" onClick={saveNotes}>Save notes</button>
          </div>
        </div>
      )}
    </div>
  )
}
