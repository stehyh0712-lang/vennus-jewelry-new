import { useEffect, useState } from 'react'
import { adminApi } from '../../lib/adminApi'

export default function Categories() {
  const [categories, setCategories] = useState([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    adminApi.listCategories()
      .then(setCategories)
      .catch((err) => setError(err.message))
  }, [])

  const change = (id, field, value) => {
    setCategories((current) =>
      current.map((category) => (category.id === id ? { ...category, [field]: value } : category)),
    )
  }

  const save = async (category) => {
    setError('')
    setNotice('')
    try {
      await adminApi.updateCategory(category.id, {
        name: category.name,
        description: category.description || '',
        sortOrder: Number(category.sortOrder),
      })
      setNotice(`${category.name} saved.`)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <span className="admin-eyebrow">Taxonomy</span>
          <h2>Categories</h2>
        </div>
      </div>
      <p className="admin-muted">Only existing categories can be edited in this phase. Product data and public categories are untouched.</p>
      {error && <div className="admin-error">{error}</div>}
      {notice && <div className="admin-notice">{notice}</div>}

      <div className="admin-panel">
        {categories.map((category) => (
          <div className="admin-category-row" key={category.id}>
            <label>Name<input value={category.name} onChange={(e) => change(category.id, 'name', e.target.value)} /></label>
            <label>Slug<input value={category.slug} readOnly /></label>
            <label>Order<input type="number" min="0" value={category.sortOrder} onChange={(e) => change(category.id, 'sortOrder', e.target.value)} /></label>
            <label>Description<input value={category.description || ''} onChange={(e) => change(category.id, 'description', e.target.value)} /></label>
            <span className="admin-muted">{category._count?.products ?? 0} products</span>
            <button type="button" className="admin-primary" onClick={() => save(category)}>Save</button>
          </div>
        ))}
      </div>
    </div>
  )
}
