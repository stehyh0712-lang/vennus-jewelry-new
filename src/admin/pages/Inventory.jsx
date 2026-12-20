import { useEffect, useState } from 'react'
import { adminApi } from '../../lib/adminApi'

const LOW_STOCK_THRESHOLD = 5

export default function Inventory() {
  const [rows, setRows] = useState([])
  const [adjustments, setAdjustments] = useState([])
  const [movements, setMovements] = useState([])
  const [search, setSearch] = useState('')
  const [lowOnly, setLowOnly] = useState(false)
  const [draft, setDraft] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = () => {
    const params = new URLSearchParams({ take: '100' })
    if (search) params.set('search', search)
    if (lowOnly) params.set('lowStock', '1')

    Promise.all([
      adminApi.listInventory(`?${params}`),
      adminApi.listAdjustments('?take=20'),
      adminApi.listStockMovements('?take=20'),
    ])
      .then(([inventoryRows, adjustmentRows, movementRows]) => {
        setRows(inventoryRows)
        setAdjustments(adjustmentRows)
        setMovements(movementRows)
      })
      .catch((err) => setError(err.message))
  }

  useEffect(load, [search, lowOnly])

  const save = async () => {
    setError('')
    setNotice('')
    if (!draft.reason.trim()) {
      setError('A reason is required for every stock adjustment.')
      return
    }
    try {
      await adminApi.adjustInventory(draft.productId, {
        availableQuantity: Number(draft.quantity),
        reason: draft.reason.trim(),
      })
      setDraft(null)
      setNotice('Inventory updated and audit records saved.')
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <span className="admin-eyebrow">Stock control</span>
          <h2>Inventory</h2>
        </div>
        {rows.some((row) => row.availableQuantity <= LOW_STOCK_THRESHOLD) && (
          <span className="admin-tag admin-tag--warn">
            Low stock: {rows.filter((row) => row.availableQuantity <= LOW_STOCK_THRESHOLD).length}
          </span>
        )}
      </div>

      <p className="admin-muted">
        Items at or below {LOW_STOCK_THRESHOLD} are flagged as low stock. Test orders and their stock
        movements are never treated as live sales inventory.
      </p>

      <div className="admin-filters">
        <input
          placeholder="Search product, slug or SKU"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="button" className={lowOnly ? 'active' : ''} onClick={() => setLowOnly((v) => !v)}>
          {lowOnly ? 'All stock' : 'Low stock only'}
        </button>
      </div>
      {error && <div className="admin-error">{error}</div>}
      {notice && <div className="admin-notice">{notice}</div>}

      <div className="admin-panel">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Product</th>
              <th>SKU</th>
              <th>Available</th>
              <th>Reserved</th>
              <th>Alert</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{row.product?.name || row.productId}</td>
                <td>{row.product?.sku || row.product?.supplierCode || '—'}</td>
                <td><strong>{row.availableQuantity}</strong></td>
                <td>{row.reservedQuantity}</td>
                <td>
                  {row.availableQuantity <= LOW_STOCK_THRESHOLD ? (
                    <span className="admin-tag admin-tag--warn">Low</span>
                  ) : (
                    <span className="admin-tag">OK</span>
                  )}
                </td>
                <td>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        productId: row.productId,
                        name: row.product?.name || row.productId,
                        quantity: row.availableQuantity,
                        reason: '',
                      })
                    }
                  >
                    Adjust
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {draft && (
        <div className="admin-panel admin-modal">
          <h3>Adjust stock — {draft.name}</h3>
          <label>New available quantity<input type="number" min="0" value={draft.quantity} onChange={(e) => setDraft({ ...draft, quantity: e.target.value })} /></label>
          <label>Reason<input value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} placeholder="Stock count, damage, return…" /></label>
          <div className="admin-modal-actions">
            <button type="button" onClick={() => setDraft(null)}>Cancel</button>
            <button type="button" className="admin-primary" onClick={save}>Save adjustment</button>
          </div>
        </div>
      )}

      <div className="admin-panel">
        <div className="admin-panel-head"><h3>Recent stock movements</h3></div>
        {movements.length === 0 ? (
          <p className="admin-muted">No stock movements recorded yet.</p>
        ) : (
          <table className="admin-table">
            <thead>
              <tr><th>Time</th><th>Product</th><th>Type</th><th>Order</th><th>Change</th><th>Balance</th></tr>
            </thead>
            <tbody>
              {movements.map((item) => (
                <tr key={item.id}>
                  <td>{new Date(item.createdAt).toLocaleString()}</td>
                  <td>{item.product?.name || item.productId}</td>
                  <td>{item.type}</td>
                  <td>{item.order?.orderNumber || '—'}</td>
                  <td>{item.delta > 0 ? '+' : ''}{item.delta}</td>
                  <td>{item.previousQuantity} → {item.newQuantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="admin-panel">
        <div className="admin-panel-head"><h3>Recent manual adjustments</h3></div>
        {adjustments.length === 0 ? (
          <p className="admin-muted">No manual adjustments recorded yet.</p>
        ) : (
          <table className="admin-table">
            <thead>
              <tr><th>Time</th><th>Product</th><th>Change</th><th>Reason</th><th>Operator</th></tr>
            </thead>
            <tbody>
              {adjustments.map((item) => (
                <tr key={item.id}>
                  <td>{new Date(item.createdAt).toLocaleString()}</td>
                  <td>{item.product?.name || item.productId}</td>
                  <td>{item.previousQuantity} → {item.newQuantity} ({item.delta > 0 ? '+' : ''}{item.delta})</td>
                  <td>{item.reason}</td>
                  <td>{item.operator?.email || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
