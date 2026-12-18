import manifestoImage from '../assets/images/manifesto-pearls.webp'
import './Manifesto.css'

function Manifesto() {
  return (
    <section className="manifesto section" id="manifesto">
      <div className="container manifesto__grid">
        <div className="manifesto__visual reveal">
          <img
            className="reveal-media"
            src={manifestoImage}
            alt="Natural pearls resting on ivory silk"
            loading="lazy"
          />
          <div className="manifesto__frame" aria-hidden="true" />
          <span className="manifesto__caption">The quiet beauty of the natural pearl</span>
        </div>

        <div className="manifesto__text reveal">
          <p className="eyebrow">Our philosophy</p>
          <h2 className="section-title manifesto__title">
            A treasure<br />
            <em>of the ocean.</em>
          </h2>
          <p className="manifesto__lead">
            No two pearls are ever alike. Each is formed slowly, patiently, in the
            heart of the sea — a singular gift that cannot be replicated.
          </p>
          <p className="manifesto__body">
            At Vennus, we seek out the rarest natural pearls for their luminous
            depth and character. Every piece is thoughtfully designed to honour
            the pearl itself, then hand-finished by master artisans. The result is
            jewelry of quiet refinement — timeless, personal, and made to be
            passed down.
          </p>
          <div className="manifesto__signature">
            <span className="manifesto__line" />
            <span>Vennus Jewelry</span>
          </div>
        </div>
      </div>
    </section>
  )
}

export default Manifesto
