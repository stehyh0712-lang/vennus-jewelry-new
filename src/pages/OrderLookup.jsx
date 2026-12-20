import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useOrderLookup } from '../lib/useStore'
import './OrderConfirmation.css'
import './OrderLookup.css'

const STATUS_LABELS = {
  AWAITING_PAYMENT: 'Awaiting payment',
  CHECKOUT_READY: 'Ready to pay',
  PAID: 'Paid',
  PAYMENT_FAILED: 'Payment not completed',
  PAYMENT_MISMATCH: 'Payment mismatch',
  CANCELLED: 'Cancelled',
  REFUND_PENDING: 'Refund pending',
  REFUNDED: 'Refunded',
}

function money(amount, currency) {
  return `${currency} ${(Number(amount || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
}

function OrderLookup() {
  const [orderNumber, setOrderNumber] = useState('')
  const [email, setEmail] = useState('')
  const [validation, setValidation] = useState('')
  const { data, error, search, submitted } = useOrderLookup()

  const handleSubmit = (event) => {
    event.preventDefault()
    if (!orderNumber.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setValidation('Enter your order number and the email used at checkout.')
      return
    }
    setValidation('')
    search(orderNumber.trim().toUpperCase(), email.trim())
  }

  const loading = Boolean(submitted && !data && !error)

  return (
    <div className="contact-page">
      <header className="page-hero page-hero--light">
        <div className="container">
          <p className="eyebrow">Order lookup</p>
          <h1 className="page-hero__title reveal">Track your order</h1>
          <p className="page-hero__lead reveal">
            Enter the order number from your confirmation page and the email address used at
            checkout. Payment status updates automatically after Stripe confirms the charge.
          </p>
        </div>
      </header>

      <section className="container contact__section">
        <form className="lookup__form reveal" onSubmit={handleSubmit}>
          <h2 className="checkout__heading">Find your order</h2>
          <div className="contact__field">
            <label htmlFor="lookup-order">Order number</label>
            <input
              id="lookup-order"
              value={orderNumber}
              onChange={(event) => setOrderNumber(event.target.value)}
              placeholder="VN-XXXXXXXX-XXXXXXXX"
              autoComplete="off"
            />
          </div>
          <div className="contact__field">
            <label htmlFor="lookup-email">Email used at checkout</label>
            <input
              id="lookup-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
            />
          </div>
          {validation && <p className="contact__error" role="alert">{validation}</p>}
          <button className="btn btn--solid" type="submit" disabled={loading}>
            {loading ? 'Searching…' : 'Look up order'}
          </button>
        </form>

        {error && (
          <div className="checkout__error" role="alert">
            <p>{error.message}</p>
            <p className="confirmation__muted">Check both fields, or contact us if you still cannot find the order.</p>
          </div>
        )}

        {data && (
          <div className="confirmation__panel lookup__result reveal">
            <div className="confirmation__head">
              <div>
                <span className="checkout__heading">Order number</span>
                <h2>{data.orderNumber}</h2>
              </div>
              <span className="confirmation__status">{STATUS_LABELS[data.status] || data.status}</span>
            </div>
            <div className="confirmation__payment">
              <div>
                <span className="checkout__heading">Order total</span>
                <strong>{money(data.totalAmount, data.currency)}</strong>
              </div>
              <div>
                <span className="checkout__heading">Payment status</span>
                <strong>{STATUS_LABELS[data.status] || data.status}</strong>
              </div>
            </div>

            {data.checkout?.checkoutUrl && (
              <div className="confirmation__invoice">
                <span className="checkout__heading">Secure payment</span>
                {data.checkout.mode === 'test' && (
                  <p className="confirmation__muted">Test mode — no real charge will be made.</p>
                )}
                <a className="btn btn--solid" href={data.checkout.checkoutUrl} target="_blank" rel="noopener noreferrer">
                  Continue to Stripe checkout
                </a>
                <p className="confirmation__muted">
                  Payment is processed securely by Stripe. The order updates automatically once the
                  charge is confirmed. No card details are collected on this site.
                </p>
              </div>
            )}

            {!data.checkout?.checkoutUrl && data.status !== 'CANCELLED' && (
              <p className="confirmation__note">
                {data.status === 'PAID'
                  ? 'Payment confirmed. We will prepare your order and contact you by email.'
                  : data.status === 'PAYMENT_FAILED'
                    ? 'The payment was not completed. Use the link in your confirmation email to try again.'
                    : 'Payment has not been started yet. Use the link in your confirmation email to pay securely.'}
              </p>
            )}

            <ul className="checkout__lines">
              {data.items.map((item, index) => (
                <li key={`${item.skuSnapshot || item.productNameSnapshot}-${index}`}>
                  <span>{item.productNameSnapshot} × {item.quantity}</span>
                  <strong>{money(item.lineTotal, data.currency)}</strong>
                </li>
              ))}
            </ul>
            <Link className="btn btn--outline" to="/shop">Continue exploring</Link>
          </div>
        )}
      </section>
    </div>
  )
}

export default OrderLookup
