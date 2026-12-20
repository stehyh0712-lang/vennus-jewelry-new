import { Link } from 'react-router-dom'
import { useStoreCategories } from '../lib/useStore'
import './Collection.css'

function Collection() {
  const categories = useStoreCategories()
  return (
    <section className="collection section" id="collection">
      <div className="container">
        <div className="collection__head text-center reveal">
          <p className="eyebrow">The collections</p>
          <h2 className="section-title">A world of natural pearls</h2>
          <p className="collection__intro">
            Five distinct origins, each with a character all its own. Discover the
            pearl that speaks to you.
          </p>
        </div>

        <div className="collection__grid">
          {categories.map((item, index) => (
            <article className="collection-card reveal" key={item.slug}>
              <Link to={`/shop?category=${item.slug}`} className="collection-card__link" aria-label={`Explore ${item.name} collection`}>
                <div className="collection-card__media">
                  <img src={item.image} alt={`${item.name} pearls`} loading="lazy" />
                  <span className="collection-card__index">0{index + 1}</span>
                </div>
                <div className="collection-card__info">
                  <span className="collection-card__origin">{item.origin}</span>
                  <h3 className="collection-card__name">{item.name}</h3>
                  <p className="collection-card__note">{item.tagline}</p>
                  <span className="collection-card__explore">Explore <span aria-hidden="true">→</span></span>
                </div>
              </Link>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}

export default Collection
