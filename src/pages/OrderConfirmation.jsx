import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { createStripeCheckout } from '../lib/storeApi'
import { useOrderConfirmation, useStripeCheckout } from '../lib/useStore'
import './OrderConfirmation.css'

const STATUS_LABELS = {
  AWAITING_PAYMENT: 'Awaiting payment',
  CHECKOUT_READY: 'Ready to pay',
  PAID: 'Paid',
  PAYMENT_FAILED: 'Payment not completed',
  CANCELLED: 'Cancelled',
  REFUND_PENDING: 'Refund pending',
  REFUNDED: 'Refunded',
}

function money(amount, currency) {
  return `${currency} ${(Number(amount || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
}

function readableError(error) {
  const text = error?.message || 'Unable to start checkout.'
  const match = text.match(/Store API \d+: (.+)$/)
  if (!match) return text
  try {
    const body = JSON.parse(match[1])
    return body.message || body.error || text
  } catch {
    return match[1]
  }
}

function OrderConfirmation() {
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  const token = params.get('token')
  const { data, loading, error, missing, reload } = useOrderConfirmation(token)
  const { data: checkout, error: checkoutError } = useStripeCheckout(token)
  const cancelled = params.get('cancelled') === '1'
  const [starting, setStarting] = useState(false)
  const [checkoutMessage, setCheckoutMessage] = useState(
    cancelled ? 'Payment was cancelled. You can try again below.' : '',
  )

  const pay = async () => {
    if (!token || starting) return
    setStarting(true)
    setCheckoutMessage('')
    try {
      const session = await createStripeCheckout(token)
      window.location.assign(session.url)
    } catch (err) {
      setCheckoutMessage(readableError(err))
      setStarting(false)
    }
  }

  const status = checkout?.status || data?.status || 'AWAITING_PAYMENT'
  const statusLabel = STATUS_LABELS[status] || status
  const checkoutUrl = checkout?.checkoutUrl || null
  const paid = status === 'PAID' || status === 'REFUNDED'

  return (
    <div className="contact-page">
      <header className="page-hero page-hero--light">
        <div className="container">
          <p className="eyebrow">Order confirmation</p>
          <h1 className="page-hero__title reveal">Thank you for your order</h1>
          <p className="page-hero__lead reveal">
            Your order is recorded. Payment is processed securely by Stripe and the order updates
            automatically once Stripe confirms the charge.
          </p>
        </div>
      </header>

      <section className="container contact__section">
        {loading && <p className="checkout__muted">Loading your order…</p>}
        {error && (
          <div className="checkout__error" role="alert">
            <p>We could not load this order: {error.message}</p>
            <button type="button" onClick={reload}>Try again</button>
          </div>
        )}
        {missing && (
          <div className="checkout__error" role="alert">
            <p>This confirmation link is not valid.</p>
            <Link to="/order-lookup">Look up your order</Link>
          </div>
        )}
        {data && (
          <div className="confirmation__panel reveal">
            <div className="confirmation__head">
              <div>
                <span className="checkout__heading">Order number</span>
                <h2>{data.orderNumber}</h2>
              </div>
              <span className="confirmation__status">{statusLabel}</span>
            </div>

            <div className="confirmation__payment">
              <div>
                <span className="checkout__heading">Order total</span>
                <strong>{money(data.totalAmount, data.currency)}</strong>
              </div>
              <div>
                <span className="checkout__heading">Payment status</span>
                <strong>{statusLabel}</strong>
              </div>
            </div>

            {!paid && data.status !== 'CANCELLED' && (
              <div className="confirmation__invoice">
                <span className="checkout__heading">Secure payment</span>
                {checkout?.mode === 'test' && (
                  <p className="confirmation__muted">Test mode — no real charge will be made.</p>
                )}
                {checkoutUrl ? (
                  <a className="btn btn--solid" href={checkoutUrl} target="_blank" rel="noopener noreferrer">
                    Continue to Stripe checkout
                  </a>
                ) : (
                  <button className="btn btn--solid" type="button" disabled={starting} onClick={pay}>
                    {starting ? 'Opening secure checkout…' : 'Pay securely with Stripe'}
                  </button>
                )}
                <p className="confirmation__muted">
                  You will be redirected to Stripe to enter payment details. This site never asks for
                  card numbers or PayPal credentials. The order updates automatically after payment.
                </p>
                {checkoutMessage && <p className="checkout__error" role="alert">{checkoutMessage}</p>}
                {checkoutError && (
                  <p className="checkout__muted">Checking payment status… {checkoutError.message}</p>
                )}
              </div>
            )}

            {paid && (
              <p className="confirmation__note">
                {status === 'REFUNDED'
                  ? 'This order has been refunded.'
                  : 'Payment confirmed. We will prepare your order and contact you by email.'}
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

            <div className="checkout__total">
              <span>Total</span>
              <strong>{money(data.totalAmount, data.currency)}</strong>
            </div>
            <p className="confirmation__ship">
              Shipping to {data.shippingCity || 'your address'}
              {data.shippingCountryCode ? `, ${data.shippingCountryCode}` : ''}
            </p>
            <div className="confirmation__actions">
              <Link className="btn btn--outline" to="/order-lookup">Track this order</Link>
              <Link className="btn btn--solid" to="/shop">Continue exploring</Link>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}

export default OrderConfirmation
