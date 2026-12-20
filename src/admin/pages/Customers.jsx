import { useEffect, useState } from 'react'
import { adminApi } from '../../lib/adminApi'

const ENVIRONMENTS = ['LIVE', 'TEST', 'ALL']

function money(cents, currency = 'USD') {
  return `${currency} ${(Number(cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
}

export default function Customers() {
  const [customers, setCustomers] = useState([])
  const [search, setSearch] = useState('')
  const [environment, setEnvironment] = useState('LIVE')
  const [detail, setDetail] = useState(null)
  const [edit, setEdit] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = () => {
    const params = new URLSearchParams({ take: '100', environment })
    if (search) params.set('search', search)
    adminApi.listCustomers(`?${params}`)
      .then(setCustomers)
      .catch((err) => setError(err.message))
  }

  useEffect(load, [search, environment])

  const open = async (id) => {
    try {
      const data = await adminApi.getCustomer(id, `?environment=${environment}`)
      setDetail(data)
      setError('')
    } catch (err) {
      setError(err.message)
    }
  }

  const openEdit = () => {
    if (!detail) return
    setEdit({
      id: detail.id,
      firstName: detail.firstName || '',
      lastName: detail.lastName || '',
      phone: detail.phone || '',
      notes: detail.notes || '',
    })
  }

  const saveEdit = async () => {
    try {
      const updated = await adminApi.updateCustomer(edit.id, {
        firstName: edit.firstName.trim() || null,
        lastName: edit.lastName.trim() || null,
        phone: edit.phone.trim() || null,
        notes: edit.notes.trim() || null,
      })
      setEdit(null)
      // 重新加载详情（带统计）
      const data = await adminApi.getCustomer(detail.id, `?environment=${environment}`)
      setDetail(data)
      setNotice(`Customer ${updated.email} updated.`)
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const exportCsv = async () => {
    const params = new URLSearchParams({ environment })
    if (search) params.set('search', search)
    try {
      await adminApi.exportCustomers(`?${params.toString()}`)
      setNotice('Customers CSV exported.')
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <span className="admin-eyebrow">Relationships</span>
          <h2>Customers</h2>
          <small className="admin-muted">Customer data is private and only accessible from the admin console.</small>
        </div>
        <button type="button" onClick={exportCsv}>Export CSV</button>
      </div>

      <div className="admin-filters">
        <input placeholder="Search email, name or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={environment} onChange={(e) => setEnvironment(e.target.value)}>
          {ENVIRONMENTS.map((item) => <option key={item} value={item}>{item} customers</option>)}
        </select>
      </div>
      {error && <div className="admin-error">{error}</div>}
      {notice && <div className="admin-notice">{notice}</div>}

      <div className="admin-panel">
        {customers.length === 0 ? (
          <p className="admin-muted">No customers found.</p>
        ) : (
          <table className="admin-table">
            <thead><tr><th>Email</th><th>Name</th><th>Phone</th><th>Orders</th><th>Created</th><th /></tr></thead>
            <tbody>
              {customers.map((customer) => (
                <tr key={customer.id}>
                  <td>{customer.email}</td>
                  <td>{[customer.firstName, customer.lastName].filter(Boolean).join(' ') || '—'}</td>
                  <td>{customer.phone || '—'}</td>
                  <td>{customer._count?.orders ?? 0}</td>
                  <td>{new Date(customer.createdAt).toLocaleString()}</td>
                  <td><button type="button" onClick={() => open(customer.id)}>View</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {detail && (
        <div className="admin-panel admin-modal admin-modal-wide">
          <div className="admin-panel-head">
            <h3>{detail.email}</h3>
            <button type="button" onClick={() => setDetail(null)}>Close</button>
          </div>
          <div className="admin-detail-grid">
            <div>
              <span className="admin-eyebrow">Profile</span>
              <p>{[detail.firstName, detail.lastName].filter(Boolean).join(' ') || '—'}</p>
              <p>{detail.phone || '—'}</p>
              <p>{detail.notes || '—'}</p>
              <button type="button" onClick={openEdit}>Edit profile</button>
            </div>
            <div>
              <span className="admin-eyebrow">Lifetime value ({environment})</span>
              <p> Orders: {detail.stats?.orderCount ?? 0}</p>
              <p> Total spent: {money(detail.stats?.totalSpent ?? 0)}</p>
              <p> Last purchase: {detail.stats?.lastPurchaseAt ? new Date(detail.stats.lastPurchaseAt).toLocaleString() : '—'}</p>
            </div>
            <div>
              <span className="admin-eyebrow">Addresses</span>
              {detail.addresses.length === 0 && <p>—</p>}
              {detail.addresses.map((address) => (
                <p key={address.id}>{address.addressLine1}, {address.city || ''} {address.countryCode}</p>
              ))}
            </div>
          </div>
          <table className="admin-table">
            <thead><tr><th>Order</th><th>Total</th><th>Payment</th><th>Fulfillment</th><th>Created</th></tr></thead>
            <tbody>
              {detail.orders.map((order) => (
                <tr key={order.id}>
                  <td>{order.orderNumber}</td>
                  <td>{money(order.totalAmount, order.currency)}</td>
                  <td>{order.paymentStatus}</td>
                  <td>{order.fulfillmentStatus}</td>
                  <td>{new Date(order.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {edit && (
        <div className="admin-panel admin-modal">
          <h3>Edit customer — {detail?.email}</h3>
          <label>First name<input value={edit.firstName} onChange={(e) => setEdit({ ...edit, firstName: e.target.value })} /></label>
          <label>Last name<input value={edit.lastName} onChange={(e) => setEdit({ ...edit, lastName: e.target.value })} /></label>
          <label>Phone<input value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></label>
          <label>Internal notes<textarea rows="3" value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></label>
          <small className="admin-muted">Email cannot be changed to preserve order attribution.</small>
          <div className="admin-modal-actions">
            <button type="button" onClick={() => setEdit(null)}>Cancel</button>
            <button type="button" className="admin-primary" onClick={saveEdit}>Save changes</button>
          </div>
        </div>
      )}
    </div>
  )
}
