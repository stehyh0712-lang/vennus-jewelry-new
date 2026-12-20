import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useCart } from '../context/useCart'
import { formatPrice } from '../context/cartUtils'
import { createStripeCheckout, submitOrder } from '../lib/storeApi'
import { useStoreProducts } from '../lib/useStore'
import './Checkout.css'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const EMPTY_FORM = {
  fullName: '',
  email: '',
  phone: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  province: '',
  postalCode: '',
  countryCode: 'US',
}

function readableError(error) {
  const text = error?.message || 'Unable to place your order.'
  const match = text.match(/Store API \d+: (.+)$/)
  if (!match) return text
  try {
    const body = JSON.parse(match[1])
    const message = body.message ?? body.error
    return Array.isArray(message) ? message.join('; ') : message || text
  } catch {
    return match[1]
  }
}

function validate(values) {
  const errors = {}
  if (!values.fullName.trim()) errors.fullName = 'Please enter your name.'
  if (!values.email.trim()) errors.email = 'Please enter your email address.'
  else if (!EMAIL_PATTERN.test(values.email.trim())) errors.email = 'Please enter a valid email address.'
  if (!values.phone.trim()) errors.phone = 'Please enter a contact number.'
  if (!values.addressLine1.trim()) errors.addressLine1 = 'Please enter your street address.'
  if (!values.city.trim()) errors.city = 'Please enter your city.'
  if (!values.province.trim()) errors.province = 'Please enter your state or province.'
  if (!values.postalCode.trim()) errors.postalCode = 'Please enter your postal code.'
  if (!/^[A-Z]{2}$/.test(values.countryCode.trim().toUpperCase())) {
    errors.countryCode = 'Use a two-letter country code.'
  }
  return errors
}

function Field({ id, label, value, onChange, error, type = 'text', placeholder = '' }) {
  return (
    <div className="contact__field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={id}
        type={type}
        placeholder={placeholder}
        value={value}
        onChange={onChange}
        aria-invalid={Boolean(error)}
      />
      {error && <span className="contact__error">{error}</span>}
    </div>
  )
}

function Checkout() {
  const navigate = useNavigate()
  const { items, clearCart } = useCart()
  const catalogQuery = useMemo(() => ({ take: 100 }), [])
  const { data: catalog, loading: catalogLoading, error: catalogError, reload } =
    useStoreProducts(catalogQuery)

  const [values, setValues] = useState(EMPTY_FORM)
  const [errors, setErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [serverError, setServerError] = useState('')

  const productById = useMemo(
    () => new Map(catalog.map((product) => [product.id, product])),
    [catalog],
  )

  const lines = useMemo(
    () =>
      items.map((item) => {
        const product = productById.get(item.id) || catalog.find((row) => row.slug === item.slug) || null
        return { item, product }
      }),
    [items, catalog, productById],
  )

  // 只用数据库当前价格展示；提交时不发送任何金额字段。
  const confirmedSubtotal = lines.reduce(
    (sum, line) => sum + (line.product?.priceCents || 0) * line.item.qty,
    0,
  )
  const unavailable = lines.some((line) => !line.product || line.product.priceCents === null)

  const update = (field) => (event) => {
    const next = event.target.value
    setValues((prev) => ({
      ...prev,
      [field]: field === 'countryCode' ? next.toUpperCase() : next,
    }))
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: '' }))
    setServerError('')
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    const nextErrors = validate(values)
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length || unavailable || submitting) return

    setSubmitting(true)
    setServerError('')
    try {
      const order = await submitOrder({
        currency: 'USD',
        email: values.email.trim(),
        fullName: values.fullName.trim(),
        phone: values.phone.trim(),
        shippingAddress: {
          countryCode: values.countryCode.trim().toUpperCase(),
          province: values.province.trim(),
          city: values.city.trim(),
          postalCode: values.postalCode.trim(),
          addressLine1: values.addressLine1.trim(),
          addressLine2: values.addressLine2.trim(),
        },
        items: lines.map((line) => ({
          productId: line.product.id,
          quantity: line.item.qty,
        })),
      })
      clearCart()
      const params = new URLSearchParams({
        orderNumber: order.orderNumber,
        token: order.confirmationToken,
      })
      // 下单成功后立刻进入 Stripe 托管收银台；创建失败时退回确认页，由用户手动重试。
      try {
        const session = await createStripeCheckout(order.confirmationToken)
        window.location.assign(session.url)
        return
      } catch (checkoutError) {
        setServerError(
          `Order ${order.orderNumber} was saved, but checkout could not start: ${readableError(checkoutError)}. ` +
          'You can retry payment from the confirmation page.',
        )
      }
      navigate(`/order-confirmation?${params.toString()}`)
    } catch (error) {
      setServerError(readableError(error))
    } finally {
      setSubmitting(false)
    }
  }

  if (items.length === 0) {
    return (
      <div className="contact-page">
        <header className="page-hero page-hero--light">
          <div className="container">
            <p className="eyebrow">Checkout</p>
            <h1 className="page-hero__title reveal">Your bag is empty</h1>
            <p className="page-hero__lead reveal">Choose a piece from the collection to continue.</p>
          </div>
        </header>
        <section className="container contact__section">
          <Link className="btn btn--solid" to="/shop">Explore the collection</Link>
        </section>
      </div>
    )
  }

  return (
    <div className="contact-page">
      <header className="page-hero page-hero--light">
        <div className="container">
          <p className="eyebrow">Checkout</p>
          <h1 className="page-hero__title reveal">Complete your order</h1>
          <p className="page-hero__lead reveal">
            We will confirm availability, payment and delivery details with you by email.
          </p>
        </div>
      </header>

      <section className="container contact__section">
        <div className="contact__grid checkout__grid">
          <form className="contact__form reveal" onSubmit={handleSubmit} noValidate>
            <div>
              <h3 className="checkout__heading">Contact details</h3>
              <Field
                id="fullName"
                label="Full name"
                value={values.fullName}
                onChange={update('fullName')}
                error={errors.fullName}
                placeholder="Your full name"
              />
              <Field
                id="email"
                label="Email"
                type="email"
                value={values.email}
                onChange={update('email')}
                error={errors.email}
                placeholder="Your email address"
              />
              <Field
                id="phone"
                label="Contact number"
                type="tel"
                value={values.phone}
                onChange={update('phone')}
                error={errors.phone}
                placeholder="Phone number"
              />
            </div>

            <div>
              <h3 className="checkout__heading">Shipping address</h3>
              <Field
                id="addressLine1"
                label="Address line 1"
                value={values.addressLine1}
                onChange={update('addressLine1')}
                error={errors.addressLine1}
                placeholder="Street address"
              />
              <Field
                id="addressLine2"
                label="Address line 2 (optional)"
                value={values.addressLine2}
                onChange={update('addressLine2')}
                error={errors.addressLine2}
                placeholder="Apartment, suite, etc."
              />
              <div className="checkout__row">
                <Field id="city" label="City" value={values.city} onChange={update('city')} error={errors.city} />
                <Field
                  id="province"
                  label="State / Province"
                  value={values.province}
                  onChange={update('province')}
                  error={errors.province}
                />
              </div>
              <div className="checkout__row">
                <Field
                  id="postalCode"
                  label="Postal code"
                  value={values.postalCode}
                  onChange={update('postalCode')}
                  error={errors.postalCode}
                />
                <Field
                  id="countryCode"
                  label="Country code"
                  value={values.countryCode}
                  onChange={update('countryCode')}
                  error={errors.countryCode}
                  placeholder="US"
                />
              </div>
            </div>

            {serverError && <p className="contact__error" role="alert">{serverError}</p>}
            <button className="btn btn--solid" type="submit" disabled={submitting || unavailable}>
              {submitting ? 'Placing order…' : 'Place order'}
            </button>
            <p className="contact__note">
              No payment is collected online. This order is saved with status “Awaiting payment”.
            </p>
          </form>

          <aside className="checkout__summary reveal" aria-label="Order summary">
            <h2 className="section-title">Your selection</h2>
            {catalogLoading && <p className="checkout__muted">Confirming current prices…</p>}
            {catalogError && (
              <div className="checkout__error">
                <p>Unable to confirm prices: {readableError(catalogError)}</p>
                <button type="button" onClick={reload}>Try again</button>
              </div>
            )}
            {!catalogLoading && !catalogError && unavailable && (
              <p className="checkout__error" role="alert">
                One or more items are no longer available. Please return to the collection.
              </p>
            )}
            <ul className="checkout__lines">
              {lines.map(({ item, product }) => (
                <li key={item.slug}>
                  <span>{item.name} × {item.qty}</span>
                  <strong>
                    {product?.priceCents === null || product?.priceCents === undefined
                      ? '—'
                      : formatPrice((product.priceCents * item.qty) / 100)}
                  </strong>
                </li>
              ))}
            </ul>
            <div className="checkout__total">
              <span>Estimated total</span>
              <strong>{formatPrice(confirmedSubtotal / 100)}</strong>
            </div>
            <small>Prices and stock are confirmed from our collection when the order is placed.</small>
          </aside>
        </div>
      </section>
    </div>
  )
}

export default Checkout
