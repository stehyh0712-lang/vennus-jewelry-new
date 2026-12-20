import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { adminApi, apiFetch } from '../../lib/adminApi'

export default function Dashboard() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    Promise.all([
      apiFetch('/health'),
      adminApi.listProducts('?take=100'),
      adminApi.listCategories(),
      adminApi.listOrders('?take=5'),
      adminApi.listCustomers('?take=100'),
      adminApi.listInventory('?take=100'),
      adminApi.statsOverview(),
    ])
      .then(([health, products, categories, orders, customers, inventory, stats]) => {
        if (!active) return
        setData({
          health,
          products,
          categories,
          orders,
          customers,
          stats,
          lowStock: inventory.filter((item) => item.availableQuantity <= 5),
        })
      })
      .catch((err) => active && setError(err.message))
    return () => {
      active = false
    }
  }, [])

  if (error) return <div className="admin-error">{error}</div>
  if (!data) return <div className="admin-muted">Loading console…</div>

  const cards = [
    { label: 'Products', value: data.products.length, to: '/admin/products' },
    { label: 'Categories', value: data.categories.length, to: '/admin/categories' },
    { label: 'Orders', value: data.orders.length, to: '/admin/orders' },
    { label: 'Customers', value: data.customers.length, to: '/admin/customers' },
    { label: 'Low stock', value: data.lowStock.length, to: '/admin/inventory' },
  ]

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <span className="admin-eyebrow">Overview</span>
          <h2>Atelier at a glance</h2>
          <small className="admin-muted">Live orders and customers only — TEST data is excluded.</small>
        </div>
        {data.lowStock.length > 0 && (
          <span className="admin-tag admin-tag--warn">{data.lowStock.length} low-stock items</span>
        )}
        <span className={`admin-status ${data.health.database.connected ? 'ok' : 'down'}`}>
          Database {data.health.database.status}
        </span>
      </div>

      <div className="admin-stat-grid">
        {cards.map((card) => (
          <Link key={card.label} to={card.to} className="admin-stat-card">
            <span>{card.label}</span>
            <strong>{card.value}</strong>
            <small>View details →</small>
          </Link>
        ))}
      </div>

      {data.stats && (
        <div className="admin-panel">
          <div className="admin-panel-head">
            <h3>LIVE business snapshot</h3>
            <Link to="/admin/finance">Full report →</Link>
          </div>
          <div className="admin-stat-grid">
            <div className="admin-stat-card"><span>LIVE orders</span><strong>{data.stats.orders.total}</strong></div>
            <div className="admin-stat-card"><span>Order sales</span><strong>${(data.stats.revenue.orderSales / 100).toFixed(2)}</strong></div>
            <div className="admin-stat-card"><span>Received (verified)</span><strong>${(data.stats.revenue.received / 100).toFixed(2)}</strong></div>
            <div className="admin-stat-card"><span>Refunded</span><strong>${(data.stats.revenue.refunded / 100).toFixed(2)}</strong></div>
          </div>
          {!data.stats.paymentIntegrated && (
            <small className="admin-muted">Payments are not connected — received amount is 0 and order totals are not treated as cash received.</small>
          )}
        </div>
      )}

      <div className="admin-panel">
        <div className="admin-panel-head">
          <h3>Recent orders</h3>
          <Link to="/admin/orders">All orders</Link>
        </div>
        {data.orders.length === 0 ? (
          <p className="admin-muted">No orders yet.</p>
        ) : (
          <table className="admin-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Total</th>
                <th>Payment</th>
                <th>Fulfillment</th>
              </tr>
            </thead>
            <tbody>
              {data.orders.map((order) => (
                <tr key={order.id}>
                  <td>{order.orderNumber}</td>
                  <td>{order.customer?.email || '—'}</td>
                  <td>{(order.totalAmount / 100).toFixed(2)} {order.currency}</td>
                  <td>{order.paymentStatus}</td>
                  <td>{order.fulfillmentStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
