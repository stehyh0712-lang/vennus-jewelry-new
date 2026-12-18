import { Link } from 'react-router-dom'
import { CATEGORIES } from '../data/products'
import './PearlGuide.css'

const GUIDE = [
  {
    title: 'Luster',
    text: 'The soul of a pearl. Look for a bright, sharp reflection and a depth of glow that seems to come from within — the result of many delicate layers of nacre.',
  },
  {
    title: 'Shape',
    text: 'From perfectly round to softly baroque, shape is a matter of character. Round pearls are classic; irregular forms are singular and impossible to repeat.',
  },
  {
    title: 'Size',
    text: 'Measured in millimetres, size influences presence. Akoya are typically 6–9mm, while Tahitian pearls span 8–14mm — larger sizes make a bolder statement.',
  },
  {
    title: 'Colour',
    text: 'Natural colour is never uniform. White, cream, gold, green and peacock overtones are all celebrated — each pearl carries its own subtle signature.',
  },
]

function PearlGuide() {
  return (
    <div className="guide-page">
      <header className="page-hero page-hero--light">
        <div className="container">
          <p className="eyebrow">Pearl guide</p>
          <h1 className="page-hero__title reveal">Understanding natural pearls</h1>
          <p className="page-hero__lead reveal">
            A short guide to the qualities that make each pearl unique — so you
            can choose with confidence and appreciation.
          </p>
        </div>
      </header>

      <section className="container guide__section">
        <div className="guide__grid">
          {GUIDE.map((item, index) => (
            <article className="guide-card reveal" key={item.title}>
              <span className="guide-card__number">0{index + 1}</span>
              <h2 className="guide-card__title">{item.title}</h2>
              <p className="guide-card__text">{item.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="guide__types">
        <div className="container">
          <h2 className="section-title text-center reveal">The five pearl families</h2>
          <div className="guide__types-grid">
            {CATEGORIES.map((category) => (
              <Link to={`/shop?category=${category.slug}`} className="guide-type reveal" key={category.slug}>
                <div className="guide-type__media">
                  <img src={category.image} alt={`${category.name} pearls`} loading="lazy" />
                </div>
                <div className="guide-type__info">
                  <span className="guide-type__origin">{category.origin}</span>
                  <h3>{category.name}</h3>
                  <p>{category.tagline}</p>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="guide__care container reveal">
        <h2 className="section-title">Caring for your pearls</h2>
        <p>
          Pearls are organic gems and deserve gentle care. Wear them often — the
          natural oils of the skin keep their luster alive. Keep them away from
          perfume, cosmetics and harsh chemicals, and store them separately in a
          soft pouch to avoid scratches.
        </p>
        <Link to="/shop" className="detail-back">Explore the collection →</Link>
      </section>
    </div>
  )
}

export default PearlGuide
