import { Link, useSearchParams } from 'react-router-dom'
import {
  CATEGORIES,
  PRODUCT_TYPES,
  getProductsByCategory,
  getProductsByType,
  getProductType,
} from '../data/products'
import './Shop.css'

function Shop() {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeCategory = searchParams.get('category') || 'all'
  const activeType = searchParams.get('type') || 'all'
  const categoryProducts = getProductsByCategory(activeCategory === 'all' ? null : activeCategory)
  const products = getProductsByType(categoryProducts, activeType === 'all' ? null : activeType)

  const selectCategory = (slug) => {
    // 切换大类时清空品类筛选，避免落在空组合上
    if (slug === 'all') {
      setSearchParams({})
    } else {
      setSearchParams({ category: slug })
    }
  }

  const selectType = (slug) => {
    const params = {}
    if (activeCategory !== 'all') params.category = activeCategory
    if (slug !== 'all') params.type = slug
    setSearchParams(params)
  }

  return (
    <div className="shop-page">
      <header className="page-hero page-hero--light">
        <div className="container">
          <p className="eyebrow">The collection</p>
          <h1 className="page-hero__title reveal">Natural pearls, considered</h1>
          <p className="page-hero__lead reveal">
            Explore our world of rare natural pearls. Each piece is selected by
            hand and finished with care — made to be treasured for generations.
          </p>
        </div>
      </header>

      <div className="container shop">
        <div className="shop__filters" role="group" aria-label="Filter by pearl type">
          <button
            type="button"
            className={`shop__filter ${activeCategory === 'all' ? 'is-active' : ''}`}
            onClick={() => selectCategory('all')}
          >
            All pearls
          </button>
          {CATEGORIES.map((category) => (
            <button
              type="button"
              key={category.slug}
              className={`shop__filter ${activeCategory === category.slug ? 'is-active' : ''}`}
              onClick={() => selectCategory(category.slug)}
            >
              {category.name}
            </button>
          ))}
        </div>

        <div className="shop__subfilters" role="group" aria-label="Filter by piece type">
          <span className="shop__subfilters-label">Piece</span>
          <button
            type="button"
            className={`shop__subfilter ${activeType === 'all' ? 'is-active' : ''}`}
            onClick={() => selectType('all')}
          >
            All pieces
          </button>
          {PRODUCT_TYPES.map((type) => (
            <button
              type="button"
              key={type.slug}
              className={`shop__subfilter ${activeType === type.slug ? 'is-active' : ''}`}
              onClick={() => selectType(type.slug)}
            >
              {type.name}
            </button>
          ))}
        </div>

        <p className="shop__count">
          {products.length} {products.length === 1 ? 'piece' : 'pieces'}
          <span className="shop__note"> · Sample products for demonstration</span>
        </p>

        <div className="shop__grid" key={`${activeCategory}-${activeType}`}>
          {products.map((product, index) => (
            <article
              className="product-card"
              key={product.slug}
              style={{ '--card-index': Math.min(index, 12) }}
            >
              <Link to={`/shop/${product.slug}`} className="product-card__link">
                <div className="product-card__media">
                  <img src={product.image} alt={product.name} loading="lazy" />
                  <span className="product-card__tag">{product.tag}</span>
                </div>
                <div className="product-card__info">
                  <h2 className="product-card__name">{product.name}</h2>
                  <span className="product-card__category">
                    {CATEGORIES.find((c) => c.slug === product.category)?.name}
                    {' · '}
                    {getProductType(product.productType)?.name}
                  </span>
                </div>
              </Link>
            </article>
          ))}
        </div>
      </div>
    </div>
  )
}

export default Shop
