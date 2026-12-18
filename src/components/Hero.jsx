import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import heroImage from '../assets/images/hero-model.webp'
import './Hero.css'

function Hero() {
  const mediaRef = useRef(null)

  // 极轻微的视差：滚动时主视觉相对容器缓慢下移，营造纵深感。
  // 移动端与 reduced-motion 用户直接跳过，避免性能与眩晕问题。
  useEffect(() => {
    const fineMotion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const wideScreen = window.matchMedia('(min-width: 769px)').matches
    if (!fineMotion || !wideScreen) return undefined

    const media = mediaRef.current
    let frame = 0

    const apply = () => {
      frame = 0
      const y = Math.min(window.scrollY, window.innerHeight) * 0.12
      media?.style.setProperty('--parallax-y', `${y.toFixed(1)}px`)
    }
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(apply)
    }

    apply()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [])

  return (
    <section className="hero" id="home-hero">
      <div className="hero__media" ref={mediaRef}>
        <img src={heroImage} alt="Model wearing an exquisite natural pearl necklace" fetchPriority="high" />
        <div className="hero__veil" />
      </div>

      <div className="hero__content container">
        <p className="eyebrow hero__eyebrow">The Natural Pearl Atelier</p>
        <h1 className="hero__title">
          <span className="hero__title-line"><span>Elegance,</span></span>
          <span className="hero__title-line"><span><em>born of the sea.</em></span></span>
        </h1>
        <p className="hero__lead">
          Rare natural pearls, shaped by time and tide. Delivered with a quiet,
          enduring grace — made to be treasured for generations.
        </p>
        <div className="hero__actions">
          <Link className="btn btn--solid" to="/shop">Shop Collection</Link>
          <Link className="btn btn--ghost" to="/our-story">Discover Our Story</Link>
        </div>
      </div>

      <Link className="hero__scroll" to="/our-story" aria-label="Discover our story">
        <span className="hero__scroll-line" />
        <span>Discover our story</span>
      </Link>
    </section>
  )
}

export default Hero
