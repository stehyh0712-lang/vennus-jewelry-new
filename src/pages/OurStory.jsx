import { Link } from 'react-router-dom'
import manifestoImage from '../assets/images/manifesto-pearls.webp'
import craftImage from '../assets/images/craft-artisan.webp'
import './OurStory.css'

function OurStory() {
  return (
    <div className="story-page">
      <header className="page-hero page-hero--light">
        <div className="container">
          <p className="eyebrow">Our story</p>
          <h1 className="page-hero__title reveal">A devotion to the natural</h1>
          <p className="page-hero__lead reveal">
            Vennus was born from a simple belief: that the rarest beauty needs
            no adornment, only recognition.
          </p>
        </div>
      </header>

      <section className="container story__section">
        <div className="story__row reveal">
          <div className="story__visual">
            <img className="reveal-media" src={manifestoImage} alt="Natural pearls on silk" loading="lazy" />
          </div>
          <div className="story__text">
            <h2 className="section-title">Where it began</h2>
            <p>
              We started with a fascination for the sea — for the quiet patience
              with which a natural pearl is formed, and the impossibility of
              ever making two alike. That wonder became the foundation of Vennus.
            </p>
            <p>
              Our aim is to seek out pearls of exceptional character and to
              design around them, rather than forcing them into a mould. Every
              piece begins with the pearl itself.
            </p>
          </div>
        </div>

        <div className="story__row story__row--reverse reveal">
          <div className="story__visual">
            <img className="reveal-media" src={craftImage} alt="Artisan at work" loading="lazy" />
          </div>
          <div className="story__text">
            <h2 className="section-title">The human touch</h2>
            <p>
              Behind every finished piece is a pair of hands — matching, stringing,
              setting, finishing. We work with artisans who share our respect for
              the material and who understand that restraint is its own kind of
              craftsmanship.
            </p>
            <p>
              The result is jewelry that feels considered rather than produced:
              quiet, personal, and made to be kept.
            </p>
          </div>
        </div>
      </section>

      <section className="story__closing">
        <div className="container text-center reveal">
          <h2 className="section-title">Discover the collection</h2>
          <p>Find the pearl that speaks to you.</p>
          <Link to="/shop" className="btn btn--solid">Shop Collection</Link>
        </div>
      </section>
    </div>
  )
}

export default OurStory
