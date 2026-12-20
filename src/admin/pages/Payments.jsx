import { useCallback, useEffect, useState } from 'react'
import { adminApi } from '../../lib/adminApi'

const STATUS_LABELS = {
  AWAITING_PAYMENT: 'Awaiting payment',
  CHECKOUT_READY: 'Checkout ready',
  PAID: 'Paid',
  PAYMENT_FAILED: 'Payment not completed',
  CANCELLED: 'Cancelled',
  REFUND_PENDING: 'Refund pending',
  REFUNDED: 'Refunded',
}

const ENVIRONMENTS = ['LIVE', 'TEST', 'ALL']
const PAYMENT_FILTERS = ['', 'PENDING', 'PAID', 'FAILED', 'REFUNDED']

const label = (status) => STATUS_LABELS[status] || status || '—'
const money = (cents, currency = 'USD') =>
  `${currency} ${(Number(cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`

export default function Payments() {
  const [environment, setEnvironment] = useState('LIVE')
  const [paymentFilter, setPaymentFilter] = useState('')
  const [search, setSearch] = useState('')
  const [payments, setPayments] = useState([])
  const [finance, setFinance] = useState(null)
  const [detail, setDetail] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(() => {
    const query = `?environment=${environment}&take=100${paymentFilter ? `&paymentStatus=${paymentFilter}` : ''}${search ? `&search=${encodeURIComponent(search)}` : ''}`
    Promise.all([adminApi.listStripePayments(query), adminApi.stripeFinance()])
      .then(([paymentData, financeData]) => {
        setPayments(paymentData.payments)
        setFinance(financeData)
      })
      .catch((err) => setError(err.message))
  }, [environment, paymentFilter, search])

  useEffect(() => { load() }, [load])

  const expire = async () => {
    setError('')
    setNotice('')
    try {
      const result = await adminApi.expireUnpaidOrders()
      setNotice(`Released inventory for ${result.released} expired unpaid order(s).`)
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <span className="admin-eyebrow">Automated checkout</span>
          <h2>Payments</h2>
          <small className="admin-muted">
            Stripe Checkout only. Payment confirmation and refunds are driven by verified Stripe webhooks.
          </small>
        </div>
        <button type="button" onClick={expire}>Release expired unpaid orders</button>
      </div>

      <div className="admin-notice">
        Payments are confirmed automatically only after Stripe verifies the charge. Manual confirmation,
        screenshots and customer messages cannot change an order to Paid.
      </div>
      {error && <div className="admin-error">{error}</div>}
      {notice && <div className="admin-notice">{notice}</div>}

      {finance && (
        <div className="admin-stat-grid">
          <div className="admin-stat-card">
            <span>Stripe mode</span>
            <strong>{finance.configured ? finance.mode.toUpperCase() : 'NOT CONFIGURED'}</strong>
          </div>
          <div className="admin-stat-card"><span>Automated checkout</span><strong>{finance.automatedCheckout ? 'On' : 'Off'}</strong></div>
          {finance.byCurrency.map((row) => (
            <div className="admin-stat-card" key={row.currency}>
              <span>{row.currency} sessions / paid / refunded / pending</span>
              <strong>
                {row.sessions} / {money(row.authorized, row.currency)} / {money(row.refunded, row.currency)} / {money(row.pending, row.currency)}
              </strong>
            </div>
          ))}
        </div>
      )}

      <div className="admin-filters">
        <select value={environment} onChange={(event) => setEnvironment(event.target.value)}>
          {ENVIRONMENTS.map((item) => <option key={item} value={item}>{item} orders</option>)}
        </select>
        <select value={paymentFilter} onChange={(event) => setPaymentFilter(event.target.value)}>
          <option value="">All payment states</option>
          {PAYMENT_FILTERS.filter(Boolean).map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <input
          placeholder="Order no / session / email"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <div className="admin-panel">
        <div className="admin-panel-head"><h3>Stripe payment history</h3></div>
        {payments.length === 0 ? (
          <p className="admin-muted">No Stripe payment records in this view.</p>
        ) : (
          <table className="admin-table">
            <thead>
              <tr>
                <th>Order</th><th>Env</th><th>Customer</th><th>Amount</th>
                <th>Status</th><th>Session</th><th>Paid at</th><th />
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <td>{payment.orderNumber}</td>
                  <td>{payment.environment}</td>
                  <td>{payment.customerEmail || '—'}</td>
                  <td>{money(payment.amount, payment.currency)}</td>
                  <td><span className="admin-tag">{label(payment.displayStatus)}</span></td>
                  <td>{payment.stripeSessionId || '—'}</td>
                  <td>{payment.paidAt ? new Date(payment.paidAt).toLocaleString() : '—'}</td>
                  <td><button type="button" onClick={() => setDetail(payment)}>Open</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {detail && (
        <div className="admin-panel admin-modal admin-modal-wide">
          <div className="admin-panel-head">
            <h3>{detail.orderNumber} — {label(detail.displayStatus)}</h3>
            <button type="button" onClick={() => setDetail(null)}>Close</button>
          </div>
          <div className="admin-detail-grid">
            <div>
              <span className="admin-eyebrow">Payment</span>
              <p>Customer: {detail.customerEmail || '—'}</p>
              <p>Amount: {money(detail.amount, detail.currency)}</p>
              <p>Mode: {detail.stripeMode || '—'}</p>
              <p>Checkout Session: {detail.stripeSessionId || '—'}</p>
              <p>PaymentIntent: {detail.stripePaymentIntentId || '—'}</p>
              <p>Refunded: {money(detail.refundedAmount, detail.currency)}</p>
            </div>
            <div>
              <span className="admin-eyebrow">Webhook events</span>
              {detail.events?.length ? (
                <table className="admin-table">
                  <thead><tr><th>Time</th><th>Action</th><th>Summary</th></tr></thead>
                  <tbody>
                    {detail.events.map((event) => (
                      <tr key={event.id}>
                        <td>{new Date(event.createdAt).toLocaleString()}</td>
                        <td>{event.action}</td>
                        <td>{event.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="admin-muted">No events yet.</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
