import { useEffect } from 'react'

/**
 * 全局滚动渐显观察器。
 * 扫描所有 .reveal 元素，进入视口时加 .is-visible 触发 CSS 过渡。
 * 用 MutationObserver 捕获路由切换 / 筛选后新挂载的元素，无需逐页手动绑定。
 * 同一父容器内的 reveal 元素自动错峰（--reveal-delay）。
 */
function RevealObserver() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined

    // 仅在 JS 就绪后才隐藏元素：无脚本 / 减少动效时内容始终可见
    document.body.classList.add('js-reveal-ready')

    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible')
            io.unobserve(entry.target)
          }
        })
      },
      { threshold: 0.08, rootMargin: '0px 0px -6% 0px' }
    )

    // 视觉类元素走遮幕揭幕，其余走文字上浮，两种节奏交替避免整页动作雷同
    const VISUAL = /visual|collection-card|guide-card|guide-type|review|story__row|related-card/

    const observe = (root) => {
      const nodes = root?.querySelectorAll?.('.reveal:not(.is-visible)') || []
      nodes.forEach((el) => {
        if (!el.dataset.revealIndexed) {
          const siblings = Array.from(el.parentElement?.children || []).filter((n) =>
            n.classList?.contains('reveal')
          )
          const index = siblings.indexOf(el)
          if (index > 0) el.style.setProperty('--reveal-delay', `${Math.min(index, 8) * 90}ms`)
          if (VISUAL.test(el.className)) el.classList.add('reveal--visual')
          el.dataset.revealIndexed = '1'
        }
        io.observe(el)
      })
    }

    observe(document)

    const mo = new MutationObserver((records) => {
      records.forEach((record) => {
        record.addedNodes.forEach((node) => {
          if (node.nodeType !== 1) return
          if (node.classList?.contains('reveal')) observe(node.parentElement || document)
          observe(node)
        })
      })
    })
    mo.observe(document.body, { childList: true, subtree: true })

    return () => {
      io.disconnect()
      mo.disconnect()
      document.body.classList.remove('js-reveal-ready')
    }
  }, [])

  return null
}

export default RevealObserver
