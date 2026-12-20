import { Link } from 'react-router-dom'
import './Footer.css'

const SHOP_LINKS = [
  { label: 'Akoya Pearls', slug: 'akoya' },
  { label: 'Tahitian Pearls', slug: 'tahitian' },
  { label: 'Freshwater Pearls', slug: 'freshwater' },
]

const HELP_LINKS = [
  { label: 'Pearl Guide', to: '/pearl-guide' },
  { label: 'Care & Maintenance', to: '/pearl-guide' },
  { label: 'Track Your Order', to: '/order-lookup' },
  { label: 'Shipping & Returns', to: '/contact' },
  { label: 'Contact Us', to: '/contact' },
]

function Footer() {
  return (
    <footer className="footer">
      <div className="container footer__inner">
        <div className="footer__brand reveal">
          <Link className="footer__logo" to="/" aria-label="Vennus Jewelry home">
            <span className="footer__logo-name">Vennus</span>
            <span className="footer__logo-sub">J E W E L R Y</span>
          </Link>
          <p className="footer__about">
            Vennus Jewelry is dedicated to the beauty of rare natural pearls —
            thoughtfully designed, hand-finished, and made to be treasured for
            generations.
          </p>
        </div>

        <div className="footer__links reveal">
          <div className="footer__col">
            <h3 className="footer__col-title">Shop</h3>
            <ul>
              {SHOP_LINKS.map((link) => (
                <li key={link.slug}>
                  <Link to={`/shop?category=${link.slug}`}>{link.label}</Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="footer__col">
            <h3 className="footer__col-title">Help</h3>
            <ul>
              {HELP_LINKS.map((link) => (
                <li key={link.label}>
                  <Link to={link.to}>{link.label}</Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="footer__col">
            <h3 className="footer__col-title">Visit</h3>
            <p className="footer__visit-text">
              Private appointments available.<br />
              Get in touch to arrange a viewing.
            </p>
            <Link className="footer__mail" to="/contact">Join our list →</Link>
          </div>
        </div>
      </div>

      <div className="container footer__bottom reveal">
        <span>© {new Date().getFullYear()} Vennus Jewelry. All rights reserved.</span>
        <div className="footer__legal">
          <Link to="/contact">Privacy Policy</Link>
          <Link to="/contact">Terms of Use</Link>
        </div>
      </div>
    </footer>
  )
}

export default Footer
