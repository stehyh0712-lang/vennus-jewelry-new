import { useState } from 'react'
import './Contact.css'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function Contact() {
  const [values, setValues] = useState({ name: '', email: '', message: '' })
  const [errors, setErrors] = useState({})
  const [sent, setSent] = useState(false)

  const update = (field) => (event) => {
    setValues((prev) => ({ ...prev, [field]: event.target.value }))
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: '' }))
    setSent(false)
  }

  const handleSubmit = (event) => {
    event.preventDefault()
    const nextErrors = {}
    if (!values.name.trim()) nextErrors.name = 'Please enter your name.'
    if (!values.email.trim()) nextErrors.email = 'Please enter your email address.'
    else if (!EMAIL_PATTERN.test(values.email.trim())) nextErrors.email = 'Please enter a valid email address.'
    if (!values.message.trim()) nextErrors.message = 'Please enter your message.'

    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    // 演示表单：暂无后端，提交仅做前端反馈。
    setSent(true)
  }

  return (
    <div className="contact-page">
      <header className="page-hero page-hero--light">
        <div className="container">
          <p className="eyebrow">Contact</p>
          <h1 className="page-hero__title reveal">We would love to hear from you</h1>
          <p className="page-hero__lead reveal">
            Whether you are looking for a particular piece or simply wish to
            learn more about natural pearls, please get in touch.
          </p>
        </div>
      </header>

      <section className="container contact__section">
        <div className="contact__grid">
          <div className="contact__details reveal">
            <h2 className="section-title">Private appointments</h2>
            <p>
              We welcome visitors by appointment. To arrange a personal viewing
              of the collection, reach out using the form and we will be in touch.
            </p>
            <div className="contact__block">
              <h3>Enquiries</h3>
              <p>hello@vennusjewelry.example</p>
            </div>
            <p className="contact__note">
              Contact details shown are placeholders for demonstration.
            </p>
          </div>

          <form className="contact__form reveal" onSubmit={handleSubmit} noValidate>
            <div className="contact__field">
              <label htmlFor="name">Name</label>
              <input
                id="name"
                name="name"
                type="text"
                placeholder="Your name"
                value={values.name}
                onChange={update('name')}
                aria-invalid={Boolean(errors.name)}
              />
              {errors.name && <span className="contact__error">{errors.name}</span>}
            </div>
            <div className="contact__field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                name="email"
                type="email"
                placeholder="Your email address"
                value={values.email}
                onChange={update('email')}
                aria-invalid={Boolean(errors.email)}
              />
              {errors.email && <span className="contact__error">{errors.email}</span>}
            </div>
            <div className="contact__field">
              <label htmlFor="message">Message</label>
              <textarea
                id="message"
                name="message"
                rows="5"
                placeholder="How can we help?"
                value={values.message}
                onChange={update('message')}
                aria-invalid={Boolean(errors.message)}
              />
              {errors.message && <span className="contact__error">{errors.message}</span>}
            </div>
            <button type="submit" className="btn btn--solid">Send message</button>
            {sent && (
              <p className="contact__echo" role="status">
                Thank you — this is a demo form; your message was not actually sent.
              </p>
            )}
          </form>
        </div>
      </section>
    </div>
  )
}

export default Contact
