import { Link } from 'react-router-dom'

function NotFound() {
  return (
    <div className="container" style={{ paddingBlock: '12rem', textAlign: 'center' }}>
      <p className="eyebrow">404</p>
      <h1 className="page-hero__title">The page could not be found</h1>
      <p style={{ color: 'var(--ink-soft)', margin: '1.5rem 0 2rem' }}>
        Perhaps it has drifted out to sea. Let us take you back.
      </p>
      <Link to="/" className="btn btn--solid">Return home</Link>
    </div>
  )
}

export default NotFound
