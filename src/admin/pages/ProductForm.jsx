import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { adminApi, imageUrl } from '../../lib/adminApi'

const EMPTY_FORM = {
  name: '',
  slug: '',
  sku: '',
  supplierCode: '',
  description: '',
  material: '',
  size: '',
  color: '',
  categorySlug: '',
  status: 'DRAFT',
  priceAmount: '',
  currency: 'USD',
  inventoryQuantity: '0',
}

export default function ProductForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [form, setForm] = useState(EMPTY_FORM)
  const [categories, setCategories] = useState([])
  const [images, setImages] = useState([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    adminApi.listCategories().then((rows) => {
      if (!active) return
      setCategories(rows)
      setForm((current) => ({
        ...current,
        categorySlug: current.categorySlug || rows[0]?.slug || '',
      }))
    }).catch((err) => active && setError(err.message))

    if (id) {
      adminApi.getProduct(id).then((product) => {
        if (!active) return
        const price = product.prices?.[0]
        setForm({
          name: product.name || '',
          slug: product.slug || '',
          sku: product.sku || '',
          supplierCode: product.supplierCode || '',
          description: product.description || '',
          material: product.material || '',
          size: product.size || '',
          color: product.color || '',
          categorySlug: product.category?.slug || '',
          status: product.status || 'DRAFT',
          priceAmount: price ? (price.amount / 100).toFixed(2) : '',
          currency: price?.currency || 'USD',
          inventoryQuantity: String(product.inventory?.availableQuantity ?? 0),
        })
        setImages(product.images || [])
      }).catch((err) => active && setError(err.message))
    }
    return () => { active = false }
  }, [id])

  const setField = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }))
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setError('')
    setNotice('')
    setBusy(true)

    const sku = form.sku.trim()
    if (sku) {
      try {
        const check = await adminApi.checkSku(sku, id || '')
        if (!check.available) {
          setError(`SKU "${sku}" already exists on product "${check.conflicting?.name || '—'}".`)
          setBusy(false)
          return
        }
      } catch (err) {
        setError(err.message)
        setBusy(false)
        return
      }
    }

    const body = {
      name: form.name.trim(),
      slug: form.slug.trim(),
      sku: sku || undefined,
      supplierCode: form.supplierCode.trim() || undefined,
      description: form.description || undefined,
      material: form.material.trim() || null,
      size: form.size.trim() || null,
      color: form.color.trim() || null,
      categorySlug: form.categorySlug,
      status: form.status,
      inventoryQuantity: Number(form.inventoryQuantity || 0),
    }
    if (form.priceAmount !== '') {
      body.price = {
        currency: form.currency,
        amount: Math.round(Number(form.priceAmount) * 100),
      }
    }
    if (id) delete body.slug

    try {
      if (id) await adminApi.updateProduct(id, body)
      else await adminApi.createProduct(body)
      navigate('/admin/products')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const handleUpload = async (event) => {
    const file = event.target.files?.[0]
    if (!file || !id) return
    setError('')
    try {
      await adminApi.uploadProductImage(id, file)
      const product = await adminApi.getProduct(id)
      setImages(product.images || [])
      setNotice('Image uploaded.')
    } catch (err) {
      setError(err.message)
    }
  }

  const removeImage = async (image) => {
    if (!window.confirm('Remove this image record? The local file will be kept.')) return
    try {
      await adminApi.deleteProductImage(id, image.id)
      setImages((current) => current.filter((item) => item.id !== image.id))
    } catch (err) {
      setError(err.message)
    }
  }

  const moveImage = async (index, direction) => {
    const target = index + direction
    if (target < 0 || target >= images.length) return
    const reordered = [...images]
    ;[reordered[index], reordered[target]] = [reordered[target], reordered[index]]
    const payload = reordered.map((image, i) => ({ id: image.id, sortOrder: i }))
    try {
      const updated = await adminApi.reorderProductImages(id, payload)
      setImages(updated)
      setNotice('Image order saved.')
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <span className="admin-eyebrow">Catalogue</span>
          <h2>{id ? 'Edit product' : 'New product'}</h2>
        </div>
      </div>

      {error && <div className="admin-error">{error}</div>}
      {notice && <div className="admin-notice">{notice}</div>}

      <form className="admin-panel admin-form" onSubmit={handleSubmit}>
        <div className="admin-form-grid">
          <label>Name<input value={form.name} onChange={setField('name')} required /></label>
          {!id && <label>Slug<input value={form.slug} onChange={setField('slug')} required /></label>}
          <label>SKU<input value={form.sku} onChange={setField('sku')} /></label>
          <label>Supplier code<input value={form.supplierCode} onChange={setField('supplierCode')} /></label>
          <label>
            Category
            <select value={form.categorySlug} onChange={setField('categorySlug')} required>
              {categories.map((category) => (
                <option key={category.id} value={category.slug}>{category.name}</option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select value={form.status} onChange={setField('status')}>
              <option value="DRAFT">Draft</option>
              <option value="ACTIVE">Active</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </label>
          <label>Price<input type="number" min="0" step="0.01" value={form.priceAmount} onChange={setField('priceAmount')} /></label>
          <label>
            Currency
            <select value={form.currency} onChange={setField('currency')}>
              <option value="USD">USD</option>
            </select>
          </label>
          <label>Stock<input type="number" min="0" step="1" value={form.inventoryQuantity} onChange={setField('inventoryQuantity')} /></label>
        </div>

        <div className="admin-form-grid">
          <label>Material<input value={form.material} onChange={setField('material')} placeholder="e.g. 18K gold" /></label>
          <label>Size<input value={form.size} onChange={setField('size')} placeholder="e.g. 5-8mm" /></label>
          <label>Color<input value={form.color} onChange={setField('color')} placeholder="e.g. White" /></label>
        </div>

        <label className="admin-full-field">
          English description
          <textarea rows="5" value={form.description} onChange={setField('description')} />
        </label>

        <button className="admin-primary" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save product'}
        </button>
      </form>

      {id && (
        <div className="admin-panel">
          <div className="admin-panel-head">
            <h3>Product images</h3>
            <label className="admin-upload">
              Upload local image
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleUpload} />
            </label>
          </div>
          {images.length === 0 ? (
            <p className="admin-muted">No images attached to this product.</p>
          ) : (
            <div className="admin-image-grid">
              {images.map((image, index) => (
                <div key={image.id} className="admin-image-card">
                  <img src={imageUrl(image.imageUrl)} alt={image.altText || ''} />
                  <div className="admin-image-actions">
                    <button type="button" disabled={index === 0} onClick={() => moveImage(index, -1)} title="Move up">↑</button>
                    <button type="button" disabled={index === images.length - 1} onClick={() => moveImage(index, 1)} title="Move down">↓</button>
                    <button type="button" onClick={() => removeImage(image)}>Remove</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
