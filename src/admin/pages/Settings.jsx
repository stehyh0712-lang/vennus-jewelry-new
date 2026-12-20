import { useEffect, useState } from 'react'
import { apiFetch, adminApi } from '../../lib/adminApi'

/**
 * 系统设置（只读健康与配置状态）。
 * 敏感值（密钥、数据库口令）永不在此展示或从后端下发。
 * 所有阈值来自后端常量，避免前后端不一致。
 */
export default function Settings() {
  const [health, setHealth] = useState(null)
  const [consistency, setConsistency] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    Promise.all([apiFetch('/health'), adminApi.inventoryConsistency()])
      .then(([h, c]) => { if (active) { setHealth(h); setConsistency(c) } })
      .catch((err) => { if (active) setError(err.message) })
    return () => { active = false }
  }, [])

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <span className="admin-eyebrow">System</span>
          <h2>Settings &amp; health</h2>
          <small className="admin-muted">Read-only status. Secrets are never displayed or returned by the API.</small>
        </div>
      </div>

      {error && <div className="admin-error">{error}</div>}

      <div className="admin-panel">
        <div className="admin-panel-head"><h3>Service status</h3></div>
        <table className="admin-table">
          <tbody>
            <tr><td>API</td><td><span className="admin-tag">online</span></td></tr>
            <tr>
              <td>Database</td>
              <td>
                {health ? (
                  <span className={`admin-status ${health.database.connected ? 'ok' : 'down'}`}>
                    {health.database.status}
                  </span>
                ) : '—'}
              </td>
            </tr>
            <tr><td>Payments</td><td><span className="admin-tag admin-tag--warn">Not connected (no simulated payments)</span></td></tr>
            <tr><td>Environment</td><td>{health?.environment || 'local development'}</td></tr>
          </tbody>
        </table>
      </div>

      <div className="admin-panel">
        <div className="admin-panel-head"><h3>Data consistency check</h3></div>
        {!consistency ? (
          <p className="admin-muted">Running check…</p>
        ) : (
          <>
            <table className="admin-table">
              <tbody>
                <tr><td>Inventory rows</td><td>{consistency.inventoryRows}</td></tr>
                <tr><td>Stock movement rows</td><td>{consistency.movementRows}</td></tr>
                <tr><td>Negative-stock products</td><td>{consistency.negativeStockProducts.length}</td></tr>
                <tr><td>Broken ledger continuity</td><td>{consistency.brokenContinuityRows}</td></tr>
                <tr><td>Wrong-signed deltas</td><td>{consistency.wrongSignedDeltaRows}</td></tr>
                <tr><td>LIVE orders without deduction movement</td><td>{consistency.liveOrdersWithoutDeductMovement}</td></tr>
              </tbody>
            </table>
            <p className={consistency.passed ? 'admin-notice' : 'admin-error'}>
              {consistency.passed
                ? 'All consistency checks passed.'
                : 'Some checks did not pass — review the figures above.'}
            </p>
            <small className="admin-muted">
              Historical TEST orders created before the ledger existed are a known exception and are not back-filled.
            </small>
          </>
        )}
      </div>

      <div className="admin-panel">
        <div className="admin-panel-head"><h3>Operational rules</h3></div>
        <ul className="admin-muted">
          <li>Low-stock threshold: available quantity ≤ 5.</li>
          <li>Every manual stock adjustment requires a reason and is audited.</li>
          <li>Only LIVE orders count toward business statistics; TEST data is isolated.</li>
          <li>Order status may only move forward; CANCELLED and DELIVERED are terminal.</li>
          <li>Cancellation restores stock exactly once (idempotent).</li>
        </ul>
      </div>
    </div>
  )
}
