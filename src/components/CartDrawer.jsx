import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useCart } from '../context/useCart'
import { formatPrice } from '../context/cartUtils'
import './CartDrawer.css'

function CartDrawer() {
  const {
    items,
    open,
    count,
    subtotal,
    justAdded,
    closeCart,
    removeItem,
    changeQty,
    clearJustAdded,
  } = useCart()
  const closeRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') closeCart()
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [open, closeCart])

  useEffect(() => {
    if (!justAdded) return undefined
    const timer = window.setTimeout(clearJustAdded, 2200)
    return () => window.clearTimeout(timer)
  }, [justAdded, clearJustAdded])

  return (
    <>
      <div
        className={`cart-scrim ${open ? 'is-open' : ''}`}
        onClick={closeCart}
        aria-hidden="true"
      />
      <aside
        className={`cart-drawer ${open ? 'is-open' : ''}`}
        role="dialog"
        aria-modal={open}
        aria-label="Shopping bag"
        aria-hidden={!open}
      >
        <div className="cart-drawer__head">
          <div>
            <p className="eyebrow">Your selection</p>
            <h2 className="cart-drawer__title">Shopping Bag {count > 0 && <span>({count})</span>}</h2>
          </div>
          <button
            ref={closeRef}
            className="cart-drawer__close"
            type="button"
            onClick={closeCart}
            aria-label="Close shopping bag"
          >
            <span />
            <span />
          </button>
        </div>

        {justAdded && (
          <p className="cart-drawer__toast" role="status">
            Added to your bag
          </p>
        )}

        <div className="cart-drawer__body">
          {items.length === 0 ? (
            <div className="cart-drawer__empty">
              <p className="cart-drawer__empty-title">Your bag is empty</p>
              <p>Discover pieces chosen for their quiet beauty.</p>
              <Link className="btn btn--solid" to="/shop" onClick={closeCart}>
                Explore the collection
              </Link>
            </div>
          ) : (
            <ul className="cart-drawer__list">
              {items.map((item) => (
                <li className="cart-line" key={item.slug}>
                  <Link to={`/shop/${item.slug}`} className="cart-line__media" onClick={closeCart}>
                    <img src={item.image} alt={item.name} loading="lazy" />
                  </Link>
                  <div className="cart-line__info">
                    <Link to={`/shop/${item.slug}`} className="cart-line__name" onClick={closeCart}>
                      {item.name}
                    </Link>
                    <span className="cart-line__price">{item.price}</span>
                    <div className="cart-line__controls">
                      <div className="cart-qty" aria-label={`Quantity of ${item.name}`}>
                        <button type="button" onClick={() => changeQty(item.slug, -1)} aria-label="Decrease quantity">−</button>
                        <span key={item.qty} className="cart-qty__value">{item.qty}</span>
                        <button type="button" onClick={() => changeQty(item.slug, 1)} aria-label="Increase quantity">+</button>
                      </div>
                      <button
                        type="button"
                        className="cart-line__remove"
                        onClick={() => removeItem(item.slug)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {items.length > 0 && (
          <div className="cart-drawer__foot">
            <div className="cart-drawer__subtotal">
              <span>Subtotal</span>
              <strong>{formatPrice(subtotal)}</strong>
            </div>
            <p className="cart-drawer__note">
              Prices are confirmed from our collection when you place the order.
            </p>
            <Link className="btn btn--solid cart-drawer__checkout" to="/checkout" onClick={closeCart}>
              Continue to checkout
            </Link>
          </div>
        )}
      </aside>
    </>
  )
}

export default CartDrawer
