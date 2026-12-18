import './Testimonials.css'

// 示例占位评价 —— 非真实客户评价，上线前请替换为经授权的顾客反馈。
const PLACEHOLDER_REVIEWS = [
  {
    quote: 'The luster is even more beautiful in person. It feels like a piece of the ocean, made personal.',
    name: 'Sample Review 01',
    detail: 'Placeholder testimonial',
  },
  {
    quote: 'Understated and exquisite. I have received countless compliments, and it still feels entirely mine.',
    name: 'Sample Review 02',
    detail: 'Placeholder testimonial',
  },
  {
    quote: 'The attention to detail is remarkable — from the packaging to the way the pearl sits against the skin.',
    name: 'Sample Review 03',
    detail: 'Placeholder testimonial',
  },
]

function Testimonials() {
  return (
    <section className="testimonials section" id="testimonials">
      <div className="container">
        <div className="testimonials__head text-center reveal">
          <p className="eyebrow">Words from our community</p>
          <h2 className="section-title">Cherished by many</h2>
          <p className="testimonials__disclaimer">
            The reviews shown below are illustrative placeholders, not verified customer feedback.
          </p>
        </div>

        <div className="testimonials__grid">
          {PLACEHOLDER_REVIEWS.map((review) => (
            <figure className="review reveal" key={review.name}>
              <span className="review__quote-mark" aria-hidden="true">“</span>
              <blockquote className="review__quote">{review.quote}</blockquote>
              <figcaption className="review__meta">
                <span className="review__name">{review.name}</span>
                <span className="review__detail">{review.detail}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  )
}

export default Testimonials
