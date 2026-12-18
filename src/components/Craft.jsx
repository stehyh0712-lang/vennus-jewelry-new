import craftImage from '../assets/images/craft-artisan.webp'
import './Craft.css'

const STEPS = [
  {
    number: '01',
    title: 'Luster',
    text: 'We judge every pearl by its orient — the soft, layered glow that emerges from within the nacre. Only pearls with exceptional depth make the cut.',
  },
  {
    number: '02',
    title: 'Selection',
    text: 'Each pearl is individually matched by hand for size, shape and tone, ensuring a harmony that feels effortless when worn.',
  },
  {
    number: '03',
    title: 'Craftsmanship',
    text: 'Our artisans string, set and finish every piece by hand, with a patience that honours the rarity of the materials they work with.',
  },
]

function Craft() {
  return (
    <section className="craft section" id="craft">
      <div className="container craft__grid">
        <div className="craft__visual reveal">
          <img className="reveal-media" src={craftImage} alt="Artisan hand-stringing natural pearls" loading="lazy" />
        </div>

        <div className="craft__content reveal">
          <p className="eyebrow">Our craft</p>
          <h2 className="section-title craft__title">From sea to treasure</h2>
          <p className="craft__intro">
            A natural pearl asks for nothing but time. Our role is simply to
            recognise its beauty — and to treat it with the reverence it deserves.
          </p>

          <div className="craft__steps">
            {STEPS.map((step) => (
              <div className="craft-step" key={step.number}>
                <span className="craft-step__number">{step.number}</span>
                <div>
                  <h3 className="craft-step__title">{step.title}</h3>
                  <p className="craft-step__text">{step.text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

export default Craft
