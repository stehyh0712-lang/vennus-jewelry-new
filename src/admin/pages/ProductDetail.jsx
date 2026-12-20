import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { adminApi, imageUrl } from '../../lib/adminApi'

export default function ProductDetail() {
  const { id } = useParams()
  const [product, setProduct] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    adminApi.getProduct(id)
      .then((data) => { if (active) setProduct(data) })
      .catch((err) => { if (active) setError(err.message) })
    return () => { active = false }
  }, [id])

  if (error) return <div className="admin-error">{error}</div>
  if (!product) return <div className="admin-muted">Loading product…</div>

  const price = product.prices?.[0]

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <span className="admin-eyebrow">Catalogue / Detail</span>
          <h2>{product.name}</h2>
        </div>
        <Link className="admin-primary" to={`/admin/products/${product.id}/edit`}>Edit product</Link>
      </div>

      <div className="admin-panel">
        <div className="admin-detail-grid">
          <div>
            <span className="admin-eyebrow">Identity</span>
            <p>Slug: {product.slug}</p>
            <p>SKU: {product.sku || product.supplierCode || '—'}</p>
            <p>Category: {product.category?.name || '—'}</p>
            <p>Status: <span className={`admin-tag ${product.status.toLowerCase()}`}>{product.status}</span></p>
          </div>
          <div>
            <span className="admin-eyebrow">Commercial</span>
            <p>Price: {price ? `${price.currency} ${(price.amount / 100).toFixed(2)}` : '—'}</p>
            <p>Stock: {product.inventory?.availableQuantity ?? 0}</p>
            <p>Created: {new Date(product.createdAt).toLocaleString()}</p>
          </div>
        </div>
        <div className="admin-full-field">
          <span className="admin-eyebrow">English description</span>
          <p>{product.description || '—'}</p>
        </div>
      </div>

      <div className="admin-panel">
        <div className="admin-panel-head"><h3>Images</h3></div>
        {product.images?.length === 0 || !product.images ? (
          <p className="admin-muted">No images attached.</p>
        ) : (
          <div className="admin-image-grid">
            {product.images.map((image) => (
              <div key={image.id} className="admin-image-card">
                <img src={imageUrl(image.imageUrl)} alt={image.altText || ''} />
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="admin-panel">
        <div className="admin-panel-head"><h3>Recent order lines</h3></div>
        {product.orderItems?.length ? (
          <table className="admin-table">
            <thead><tr><th>Order</th><th>Qty</th><th>Unit</th></tr></thead>
            <tbody>
              {product.orderItems.map((item) => (
                <tr key={item.id}>
                  <td>{item.orderId}</td>
                  <td>{item.quantity}</td>
                  <td>{(item.unitPrice / 100).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="admin-muted">No order references.</p>
        )}
      </div>
    </div>
  )
}
