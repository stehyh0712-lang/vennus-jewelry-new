import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { PRODUCT_TYPES, getProductType } from '../data/products'
import { useStoreCategories, useStoreProducts } from '../lib/useStore'
import './Shop.css'

const SORT_OPTIONS = [
  { value: 'featured', label: 'Featured' },
  { value: 'name-asc', label: 'Name A–Z' },
  { value: 'name-desc', label: 'Name Z–A' },
  { value: 'price-asc', label: 'Price: low to high' },
  { value: 'price-desc', label: 'Price: high to low' },
]

function Shop() {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeCategory = searchParams.get('category') || 'all'
  const activeType = searchParams.get('type') || 'all'
  const search = searchParams.get('q') || ''
  const sort = searchParams.get('sort') || 'featured'

  const categories = useStoreCategories()
  const params = useMemo(
    () => ({
      category: activeCategory === 'all' ? '' : activeCategory,
      productType: activeType === 'all' ? '' : activeType,
      search,
      sort,
      take: 100,
    }),
    [activeCategory, activeType, search, sort],
  )
  const { data: products, loading, error, reload } = useStoreProducts(params)

  const withCommonParams = (next) => {
    if (search) next.q = search
    if (sort !== 'featured') next.sort = sort
    return next
  }

  const selectCategory = (slug) => {
    // 切换大类时清空品类筛选，避免落在空组合上
    const next = withCommonParams(slug === 'all' ? {} : { category: slug })
    setSearchParams(next)
  }

  const selectType = (slug) => {
    const next = {}
    if (activeCategory !== 'all') next.category = activeCategory
    if (slug !== 'all') next.type = slug
    setSearchParams(withCommonParams(next))
  }

  const setSearch = (value) => {
    const next = {}
    if (activeCategory !== 'all') next.category = activeCategory
    if (activeType !== 'all') next.type = activeType
    if (value) next.q = value
    if (sort !== 'featured') next.sort = sort
    setSearchParams(next)
  }

  const setSort = (value) => {
    const next = {}
    if (activeCategory !== 'all') next.category = activeCategory
    if (activeType !== 'all') next.type = activeType
    if (search) next.q = search
    if (value !== 'featured') next.sort = value
    setSearchParams(next)
  }

  const clearFilters = () => setSearchParams({})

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
          {categories.map((category) => (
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

        <div className="shop__tools">
          <label className="shop__search">
            <span className="shop__tools-label">Search</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name, slug or SKU"
              aria-label="Search the collection"
            />
          </label>
          <label className="shop__sort">
            <span className="shop__tools-label">Sort</span>
            <select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Sort products">
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
        </div>

        <p className="shop__count" role="status" aria-live="polite">
          {loading ? 'Loading the collection…' : `${products.length} ${products.length === 1 ? 'piece' : 'pieces'}`}
          {!loading && <span className="shop__note"> · From our current catalogue</span>}
        </p>

        {error ? (
          <div className="shop__state" role="alert">
            <p className="shop__state-title">We couldn’t load the collection.</p>
            <p>{error.message || 'Please check the local API and try again.'}</p>
            <button type="button" className="btn btn--solid" onClick={reload}>Try again</button>
          </div>
        ) : loading ? (
          <div className="shop__state" aria-live="polite">
            <p className="shop__state-title">Gathering the collection…</p>
          </div>
        ) : products.length === 0 ? (
          <div className="shop__state">
            <p className="shop__state-title">No pieces found</p>
            <p>Try a different search or clear the filters.</p>
            <button type="button" className="btn btn--ghost-detail" onClick={clearFilters}>Clear filters</button>
          </div>
        ) : (
          <div className="shop__grid" key={`${activeCategory}-${activeType}-${search}-${sort}`}>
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
                      {product.categoryName}
                      {' · '}
                      {getProductType(product.productType)?.name}
                    </span>
                  </div>
                </Link>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export default Shop
