import { useEffect, useState } from 'react'
import { adminApi } from '../../lib/adminApi'

function money(cents, currency = 'USD') {
  return `${currency} ${(Number(cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
}

export default function Finance() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    adminApi.statsOverview()
      .then((value) => { if (active) setData(value) })
      .catch((err) => { if (active) setError(err.message) })
    return () => { active = false }
  }, [])

  if (error) return <div className="admin-error">{error}</div>
  if (!data) return <div className="admin-muted">Loading financial overview…</div>

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <span className="admin-eyebrow">Business intelligence</span>
          <h2>Finance &amp; performance</h2>
          <small className="admin-muted">LIVE orders only. TEST data is excluded from every figure.</small>
        </div>
        <span className="admin-tag admin-tag--warn">Manual PayPal Invoice</span>
      </div>

      <div className="admin-notice">
        Payments are collected through manual PayPal Personal Invoices. Only amounts verified by an
        administrator inside PayPal count as received. There is no automatic checkout or webhook.
        {data.manualPayments?.byCurrency?.length
          ? ` Verified invoices by invoice currency: ${data.manualPayments.byCurrency.map((row) => `${row.currency} ${(row.confirmed / 100).toFixed(2)}`).join(' · ')}.`
          : ''}
      </div>

      <div className="admin-stat-grid">
        <div className="admin-stat-card"><span>Total orders (LIVE)</span><strong>{data.orders.total}</strong></div>
        <div className="admin-stat-card"><span>Paid orders</span><strong>{data.orders.paid}</strong></div>
        <div className="admin-stat-card"><span>Awaiting payment</span><strong>{data.orders.pending}</strong></div>
        <div className="admin-stat-card"><span>Cancelled</span><strong>{data.orders.cancelled}</strong></div>
        <div className="admin-stat-card"><span>Order sales</span><strong>{money(data.revenue.orderSales, data.currency)}</strong></div>
        <div className="admin-stat-card"><span>Received (order amount basis)</span><strong>{money(data.revenue.received, data.currency)}</strong></div>
        <div className="admin-stat-card"><span>Refunded</span><strong>{money(data.revenue.refunded, data.currency)}</strong></div>
        <div className="admin-stat-card"><span>Inventory value</span><strong>{money(data.inventory.value, data.currency)}</strong></div>
        <div className="admin-stat-card"><span>Inventory units</span><strong>{data.inventory.units}</strong></div>
      </div>

      <div className="admin-panel">
        <div className="admin-panel-head"><h3>Top products by units</h3></div>
        {data.topProducts.length === 0 ? (
          <p className="admin-muted">No sales data yet.</p>
        ) : (
          <table className="admin-table">
            <thead><tr><th>Product</th><th>SKU</th><th>Units</th><th>Revenue</th></tr></thead>
            <tbody>
              {data.topProducts.map((row, i) => (
                <tr key={i}>
                  <td>{row.name}</td>
                  <td>{row.sku || '—'}</td>
                  <td>{row.units}</td>
                  <td>{money(row.revenue, data.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="admin-panel">
        <div className="admin-panel-head"><h3>Top customers by spend</h3></div>
        {data.topCustomers.length === 0 ? (
          <p className="admin-muted">No customer purchase data yet.</p>
        ) : (
          <table className="admin-table">
            <thead><tr><th>Email</th><th>Orders</th><th>Spent</th></tr></thead>
            <tbody>
              {data.topCustomers.map((row, i) => (
                <tr key={i}>
                  <td>{row.email || '—'}</td>
                  <td>{row.orders}</td>
                  <td>{money(row.spent, data.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="admin-panel">
        <div className="admin-panel-head"><h3>Sales trend</h3></div>
        <div className="admin-detail-grid">
          <div>
            <span className="admin-eyebrow">Daily</span>
            {data.trends.daily.length === 0 ? <p className="admin-muted">No data</p> : (
              <table className="admin-table">
                <thead><tr><th>Date</th><th>Orders</th><th>Amount</th></tr></thead>
                <tbody>
                  {data.trends.daily.slice(-14).map((row) => (
                    <tr key={row.date}><td>{row.date}</td><td>{row.orders}</td><td>{money(row.amount, data.currency)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div>
            <span className="admin-eyebrow">Weekly / Monthly</span>
            <table className="admin-table">
              <thead><tr><th>Period</th><th>Orders</th><th>Amount</th></tr></thead>
              <tbody>
                {[...data.trends.weekly.slice(-6).map((r) => ({ ...r, kind: 'W' })), ...data.trends.monthly.slice(-6).map((r) => ({ ...r, kind: 'M' }))].map((row) => (
                  <tr key={`${row.kind}-${row.period}`}>
                    <td>{row.kind}: {row.period}</td><td>{row.orders}</td><td>{money(row.amount, data.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="admin-panel">
        <div className="admin-panel-head"><h3>Conversion</h3></div>
        <p className="admin-muted">Conversion rate requires traffic analytics data, which is not connected. No value is fabricated.</p>
        <p><strong>暂无数据</strong></p>
      </div>
    </div>
  )
}
