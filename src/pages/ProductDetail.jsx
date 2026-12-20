import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useCart } from '../context/useCart'
import { useStoreProduct, useStoreProducts } from '../lib/useStore'
import './ProductDetail.css'

function ProductDetail() {
  const { slug } = useParams()
  const { data: product, loading, error, missing, reload } = useStoreProduct(slug)
  const { data: catalogue } = useStoreProducts({ category: product?.category || '', take: 12 })
  const [view, setView] = useState({ slug: null, index: 0, zoom: false })
  const activeImage = view.slug === slug ? view.index : 0
  const zoom = view.slug === slug ? view.zoom : false
  const selectImage = (index) => setView({ slug, index, zoom: false })
  const toggleZoom = () => setView({ slug, index: activeImage, zoom: !zoom })
  const { addItem } = useCart()

  const related = useMemo(
    () => catalogue.filter((item) => item.slug !== slug).slice(0, 4),
    [catalogue, slug],
  )

  if (loading) {
    return (
      <div className="container detail-missing" aria-live="polite">
        <p className="eyebrow">The collection</p>
        <h1 className="page-hero__title">Loading this piece…</h1>
      </div>
    )
  }

  if (error) {
    return (
      <div className="container detail-missing" role="alert">
        <p className="eyebrow">Unable to load</p>
        <h1 className="page-hero__title">We couldn’t load this piece.</h1>
        <p>{error.message || 'Please check the local API and try again.'}</p>
        <button type="button" className="btn btn--solid" onClick={reload}>Try again</button>
        <Link to="/shop" className="detail-back">← Back to collection</Link>
      </div>
    )
  }

  if (missing || !product) {
    return (
      <div className="container detail-missing">
        <p className="eyebrow">Not found</p>
        <h1 className="page-hero__title">This piece is no longer available</h1>
        <Link to="/shop" className="detail-back">← Back to collection</Link>
      </div>
    )
  }

  const category = { name: product.categoryName }
  const gallery = product.gallery.length ? product.gallery : product.image ? [product.image] : []

  return (
    <div className="detail-page">
      <div className="container">
        <nav className="detail-breadcrumb" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span>/</span>
          <Link to="/shop">Shop</Link>
          <span>/</span>
          <Link to={`/shop?category=${product.category}`}>{category.name}</Link>
          <span>/</span>
          <span className="detail-breadcrumb__current">{product.name}</span>
        </nav>

        <div className="detail">
          <div className="detail__gallery">
            <div
              className={`detail__main-image ${zoom ? 'is-zoom' : ''}`}
              onClick={toggleZoom}
              role="button"
              tabIndex={0}
              aria-label={zoom ? 'Close enlarged view' : 'Click to enlarge image'}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  toggleZoom()
                }
              }}
            >
              <img key={activeImage} src={gallery[activeImage]} alt={product.name} />
              <span className="detail__tag">{product.tag}</span>
              <span className="detail__zoom-hint" aria-hidden="true">{zoom ? '− Close' : '+ Enlarge'}</span>
            </div>
            {gallery.length > 1 && (
              <div className="detail__thumbs">
                {gallery.map((image, index) => (
                  <button
                    type="button"
                    key={image}
                    className={`detail__thumb ${activeImage === index ? 'is-active' : ''}`}
                    onClick={() => selectImage(index)}
                    aria-label={`View image ${index + 1}`}
                  >
                    <img src={image} alt="" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="detail__info">
            <p className="eyebrow">{category.name} pearls</p>
            <h1 className="detail__title">{product.name}</h1>
            <p className="detail__price">{product.price === '—' ? 'Price on request' : product.price}</p>
            <p className="detail__description">{product.description}</p>

            <ul className="detail__features">
              {product.details.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>

            <div className="detail__actions">
              <div className="detail__action-row">
                <button
                  className="btn btn--solid"
                  type="button"
                  onClick={() => addItem(product)}
                >
                  Add to Bag
                </button>
                <Link className="btn btn--ghost-detail" to="/contact">Enquire</Link>
              </div>
              <Link className="detail__back-link" to="/shop">← Back to collection</Link>
            </div>

            {product.supplierCode && (
              <p className="detail__sku">Reference · {product.supplierCode}</p>
            )}

            <p className="detail__disclaimer">
              This piece is shown from our current catalogue. Enquiries are not processed online.
            </p>
          </div>
        </div>

        {related.length > 0 && (
          <section className="detail__related">
            <h2 className="section-title">More from {category.name}</h2>
            <div className="detail__related-grid">
              {related.map((item) => (
                <Link to={`/shop/${item.slug}`} className="related-card reveal" key={item.slug}>
                  <div className="related-card__media">
                    <img src={item.image} alt={item.name} loading="lazy" />
                  </div>
                  <h3>{item.name}</h3>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}

export default ProductDetail
