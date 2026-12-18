import { useState } from 'react'
import './Newsletter.css'

function Newsletter() {
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')

  const handleSubmit = (event) => {
    event.preventDefault()
    const value = email.trim()
    if (!value) {
      setMessage({ type: 'error', text: 'Please enter your email address.' })
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setMessage({ type: 'error', text: 'Please enter a valid email address.' })
      return
    }
    // 演示表单：暂无后端，提交仅做前端反馈。
    setMessage({ type: 'success', text: 'Thank you — this is a demo form; no address was actually submitted.' })
  }

  return (
    <section className="newsletter section" id="newsletter">
      <div className="container newsletter__inner text-center reveal">
        <p className="eyebrow">Stay close to the sea</p>
        <h2 className="section-title newsletter__title">A note from the atelier</h2>
        <p className="newsletter__lead">
          Be the first to discover new collections, pearl stories and private
          appointments. Quietly, occasionally, and always with intention.
        </p>

        <form className="newsletter__form" onSubmit={handleSubmit} noValidate>
          <label className="sr-only" htmlFor="newsletter-email">Email address</label>
          <input
            id="newsletter-email"
            type="email"
            placeholder="Your email address"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value)
              if (message) setMessage('')
            }}
            aria-invalid={message?.type === 'error'}
          />
          <button type="submit">Subscribe</button>
        </form>

        {message && (
          <p className={`newsletter__echo newsletter__echo--${message.type}`} role="status">
            {message.text}
          </p>
        )}
        <p className="newsletter__privacy">By subscribing, you agree to receive occasional emails from Vennus Jewelry.</p>
      </div>
    </section>
  )
}

export default Newsletter
