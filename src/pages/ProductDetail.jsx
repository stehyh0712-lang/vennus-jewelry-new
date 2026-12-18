import { Link, useParams } from 'react-router-dom'
import { getProduct, getProductsByCategory, CATEGORIES } from '../data/products'
import { useCart } from '../context/useCart'
import { useState } from 'react'
import './ProductDetail.css'

function ProductDetail() {
  const { slug } = useParams()
  const product = getProduct(slug)
  const [activeImage, setActiveImage] = useState(0)
  const [zoom, setZoom] = useState(false)
  const { addItem } = useCart()

  if (!product) {
    return (
      <div className="container detail-missing">
        <p className="eyebrow">Not found</p>
        <h1 className="page-hero__title">This piece is no longer available</h1>
        <Link to="/shop" className="detail-back">← Back to collection</Link>
      </div>
    )
  }

  const category = CATEGORIES.find((c) => c.slug === product.category)
  const related = getProductsByCategory(product.category).filter((p) => p.slug !== slug)

  return (
    <div className="detail-page">
      <div className="container">
        <nav className="detail-breadcrumb" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span>/</span>
          <Link to="/shop">Shop</Link>
          <span>/</span>
          <Link to={`/shop?category=${product.category}`}>{category?.name}</Link>
          <span>/</span>
          <span className="detail-breadcrumb__current">{product.name}</span>
        </nav>

        <div className="detail">
          <div className="detail__gallery">
            <div
              className={`detail__main-image ${zoom ? 'is-zoom' : ''}`}
              onClick={() => setZoom((v) => !v)}
              role="button"
              tabIndex={0}
              aria-label={zoom ? 'Close enlarged view' : 'Click to enlarge image'}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  setZoom((v) => !v)
                }
              }}
            >
              <img key={activeImage} src={product.gallery[activeImage]} alt={product.name} />
              <span className="detail__tag">{product.tag}</span>
              <span className="detail__zoom-hint" aria-hidden="true">{zoom ? '− Close' : '+ Enlarge'}</span>
            </div>
            {product.gallery.length > 1 && (
              <div className="detail__thumbs">
                {product.gallery.map((image, index) => (
                  <button
                    type="button"
                    key={image}
                    className={`detail__thumb ${activeImage === index ? 'is-active' : ''}`}
                    onClick={() => setActiveImage(index)}
                    aria-label={`View image ${index + 1}`}
                  >
                    <img src={image} alt="" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="detail__info">
            <p className="eyebrow">{category?.name} pearls</p>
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

            <p className="detail__disclaimer">
              This is a sample product for demonstration. No purchase or enquiry is processed.
            </p>
          </div>
        </div>

        {related.length > 0 && (
          <section className="detail__related">
            <h2 className="section-title">More from {category?.name}</h2>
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
