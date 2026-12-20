import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { adminApi } from '../../lib/adminApi'

const PAGE_SIZE = 10

export default function Products() {
  const [products, setProducts] = useState([])
  const [categories, setCategories] = useState([])
  const [search, setSearch] = useState('')
  const [categorySlug, setCategorySlug] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(() => {
    const params = new URLSearchParams()
    if (search) params.set('search', search)
    if (categorySlug) params.set('categorySlug', categorySlug)
    if (status) params.set('status', status)

    const listParams = new URLSearchParams(params)
    listParams.set('take', String(PAGE_SIZE))
    listParams.set('skip', String(page * PAGE_SIZE))

    Promise.all([
      adminApi.listProducts(`?${listParams}`),
      adminApi.countProducts(`?${params}`),
      adminApi.listCategories(),
    ])
      .then(([productRows, countRow, categoryRows]) => {
        setProducts(productRows)
        setTotal(countRow.total)
        setCategories(categoryRows)
      })
      .catch((err) => setError(err.message))
  }, [search, categorySlug, status, page])

  useEffect(() => {
    load()
  }, [load])

  const resetPage = (setter) => (value) => {
    setter(value)
    setPage(0)
  }

  const toggleStatus = async (product) => {
    const nextStatus = product.status === 'ACTIVE' ? 'DRAFT' : 'ACTIVE'
    try {
      await adminApi.updateProduct(product.id, { status: nextStatus })
      setNotice(`${product.name} is now ${nextStatus}.`)
      setError('')
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const remove = async (product) => {
    const ok = window.confirm(`Delete "${product.name}"? This cannot be undone.`)
    if (!ok) return
    try {
      await adminApi.deleteProduct(product.id)
      setNotice(`${product.name} deleted.`)
      setError('')
      if (products.length === 1 && page > 0) setPage((p) => p - 1)
      else load()
    } catch (err) {
      // 服务器会阻止删除已关联订单的商品，并把原因显示在这里。
      setError(err.message)
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <span className="admin-eyebrow">Catalogue</span>
          <h2>Products</h2>
        </div>
        <Link className="admin-primary" to="/admin/products/new">New product</Link>
      </div>

      <div className="admin-filters">
        <input
          placeholder="Search name, slug, SKU or supplier code"
          value={search}
          onChange={(e) => resetPage(setSearch)(e.target.value)}
        />
        <select value={categorySlug} onChange={(e) => resetPage(setCategorySlug)(e.target.value)}>
          <option value="">All categories</option>
          {categories.map((category) => (
            <option key={category.id} value={category.slug}>{category.name}</option>
          ))}
        </select>
        <select value={status} onChange={(e) => resetPage(setStatus)(e.target.value)}>
          <option value="">All statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="DRAFT">Draft</option>
          <option value="ARCHIVED">Archived</option>
        </select>
      </div>

      {error && <div className="admin-error">{error}</div>}
      {notice && <div className="admin-notice">{notice}</div>}

      <div className="admin-panel">
        {products.length === 0 ? (
          <p className="admin-muted">No products match this filter.</p>
        ) : (
          <table className="admin-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th>SKU</th>
                <th>Price</th>
                <th>Stock</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => {
                const price = product.prices?.[0]
                return (
                  <tr key={product.id}>
                    <td>
                      <Link to={`/admin/products/${product.id}`}><strong>{product.name}</strong></Link>
                      <small>{product.slug}</small>
                    </td>
                    <td>{product.category?.name || '—'}</td>
                    <td>{product.sku || product.supplierCode || '—'}</td>
                    <td>{price ? `${price.currency} ${(price.amount / 100).toFixed(2)}` : '—'}</td>
                    <td>{product.inventory?.availableQuantity ?? 0}</td>
                    <td><span className={`admin-tag ${product.status.toLowerCase()}`}>{product.status}</span></td>
                    <td className="admin-actions">
                      <Link to={`/admin/products/${product.id}`}>View</Link>
                      <Link to={`/admin/products/${product.id}/edit`}>Edit</Link>
                      <button type="button" onClick={() => toggleStatus(product)}>
                        {product.status === 'ACTIVE' ? 'Unlist' : 'Publish'}
                      </button>
                      <button type="button" className="danger" onClick={() => remove(product)}>Delete</button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="admin-pagination">
        <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</button>
        <span>Page {page + 1} of {totalPages} · {total} product{total === 1 ? '' : 's'}</span>
        <button type="button" disabled={page + 1 >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
      </div>
    </div>
  )
}
