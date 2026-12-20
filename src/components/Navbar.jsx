import { useEffect, useRef, useState } from 'react'
import { NavLink, Link, useLocation } from 'react-router-dom'
import { PRODUCT_TYPES } from '../data/products'
import { useCart } from '../context/useCart'
import { useStoreCategories } from '../lib/useStore'
import './Navbar.css'

const NAV_LINKS = [
  { label: 'Home', to: '/' },
  { label: 'Shop', to: '/shop', dropdown: true },
  { label: 'Our Story', to: '/our-story' },
  { label: 'Pearl Guide', to: '/pearl-guide' },
  { label: 'Contact', to: '/contact' },
]

function Navbar() {
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const location = useLocation()
  const { count, openCart } = useCart()
  const categories = useStoreCategories()
  // 首页 Hero 是深色背景配白字；其余页面顶部是浅色背景，需深色字才清晰
  const lightTop = location.pathname !== '/'

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    document.body.style.overflow = menuOpen ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [menuOpen])

  // 路由变化（含浏览器前进/后退）时收起菜单，避免遮挡新页面
  const lastLocationRef = useRef(`${location.pathname}${location.search}`)
  useEffect(() => {
    const key = `${location.pathname}${location.search}`
    if (key === lastLocationRef.current) return undefined
    lastLocationRef.current = key
    const timer = window.setTimeout(() => setMenuOpen(false), 0)
    return () => window.clearTimeout(timer)
  }, [location.pathname, location.search])

  const closeMenu = () => setMenuOpen(false)

  return (
    <header className={`navbar ${scrolled ? 'is-scrolled' : ''} ${lightTop ? 'navbar--light-top' : ''} ${menuOpen ? 'navbar--menu-open' : ''}`}>
      <div className="navbar__inner container">
        <Link className="navbar__brand" to="/" onClick={closeMenu} aria-label="Vennus Jewelry home">
          <span className="navbar__brand-name">Vennus</span>
          <span className="navbar__brand-sub">J E W E L R Y</span>
        </Link>

        <nav id="site-menu" className={`navbar__links ${menuOpen ? 'is-open' : ''}`} aria-label="Main navigation">
          {NAV_LINKS.map((link) =>
            link.dropdown ? (
              <div className="navbar__shop" key={link.label}>
                <NavLink
                  to={link.to}
                  className={({ isActive }) => `navbar__link navbar__shop-trigger ${isActive ? 'is-active' : ''}`}
                  onClick={closeMenu}
                >
                  {link.label} <span className="navbar__caret" aria-hidden="true">⌄</span>
                </NavLink>
                <div className="navbar__dropdown" role="group" aria-label="Shop by pearl type and piece">
                  <div className="navbar__dropdown-grid">
                    {categories.map((category) => (
                      <div className="navbar__dropdown-col" key={category.slug}>
                        <Link
                          className="navbar__dropdown-head"
                          to={`/shop?category=${category.slug}`}
                          onClick={closeMenu}
                        >
                          {category.name}
                        </Link>
                        <ul className="navbar__dropdown-list">
                          {PRODUCT_TYPES.map((type) => (
                            <li key={type.slug}>
                              <Link
                                to={`/shop?category=${category.slug}&type=${type.slug}`}
                                onClick={closeMenu}
                              >
                                {type.name}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <NavLink
                key={link.label}
                to={link.to}
                end={link.to === '/'}
                className={({ isActive }) => `navbar__link ${isActive ? 'is-active' : ''}`}
                onClick={closeMenu}
              >
                {link.label}
              </NavLink>
            )
          )}
          <Link className="navbar__mobile-cta" to="/contact" onClick={closeMenu}>
            Join the list
          </Link>
        </nav>

        <div className="navbar__actions">
          <Link className="navbar__cta" to="/contact">Join the list</Link>
          <button
            className="navbar__bag"
            type="button"
            onClick={openCart}
            aria-label={`Open shopping bag, ${count} ${count === 1 ? 'item' : 'items'}`}
          >
            <svg viewBox="0 0 24 28" aria-hidden="true" fill="none">
              <path d="M3 8h18l-1.5 18h-15L3 8Z" stroke="currentColor" strokeWidth="1.2" />
              <path d="M8 9V6a4 4 0 0 1 8 0v3" stroke="currentColor" strokeWidth="1.2" />
            </svg>
            {count > 0 && <span key={count} className="navbar__bag-count">{count}</span>}
          </button>
          <button
            className={`navbar__toggle ${menuOpen ? 'is-open' : ''}`}
            type="button"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            aria-controls="site-menu"
            onClick={() => setMenuOpen((v) => !v)}
          >
            <span />
            <span />
          </button>
        </div>
      </div>
    </header>
  )
}

export default Navbar
