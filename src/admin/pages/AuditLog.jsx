import { useEffect, useState } from 'react'
import { adminApi } from '../../lib/adminApi'

export default function AuditLog() {
  const [rows, setRows] = useState([])
  const [total, setTotal] = useState(0)
  const [actions, setActions] = useState([])
  const [action, setAction] = useState('')
  const [resourceType, setResourceType] = useState('')
  const [skip, setSkip] = useState(0)
  const [error, setError] = useState('')
  const take = 20

  useEffect(() => {
    adminApi.auditActions().then(setActions).catch(() => undefined)
  }, [])

  const load = () => {
    const params = new URLSearchParams({ take: String(take), skip: String(skip) })
    if (action) params.set('action', action)
    if (resourceType) params.set('resourceType', resourceType)
    adminApi.auditLogs(`?${params}`)
      .then((data) => { setRows(data.rows); setTotal(data.total) })
      .catch((err) => setError(err.message))
  }

  useEffect(load, [action, resourceType, skip])

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <span className="admin-eyebrow">Governance</span>
          <h2>Audit log</h2>
          <small className="admin-muted">Immutable record of administrative actions. Total: {total}</small>
        </div>
      </div>

      <div className="admin-filters">
        <select value={action} onChange={(e) => { setAction(e.target.value); setSkip(0) }}>
          <option value="">All actions</option>
          {actions.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <input placeholder="Resource type (e.g. Product)" value={resourceType} onChange={(e) => { setResourceType(e.target.value); setSkip(0) }} />
      </div>
      {error && <div className="admin-error">{error}</div>}

      <div className="admin-panel">
        {rows.length === 0 ? (
          <p className="admin-muted">No audit entries match this filter.</p>
        ) : (
          <table className="admin-table">
            <thead>
              <tr><th>Time</th><th>Admin</th><th>Action</th><th>Resource</th><th>Summary</th><th>IP</th></tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>{new Date(row.createdAt).toLocaleString()}</td>
                  <td>{row.adminEmail || '—'}</td>
                  <td><span className="admin-tag">{row.action}</span></td>
                  <td>{row.resourceType}{row.resourceId ? `: ${row.resourceId.slice(0, 8)}` : ''}</td>
                  <td>{row.summary}</td>
                  <td>{row.ip || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="admin-modal-actions">
        <button type="button" disabled={skip === 0} onClick={() => setSkip((v) => Math.max(0, v - take))}>Previous</button>
        <span className="admin-muted">{skip + 1}–{Math.min(skip + take, total)} of {total}</span>
        <button type="button" disabled={skip + take >= total} onClick={() => setSkip((v) => v + take)}>Next</button>
      </div>
    </div>
  )
}
