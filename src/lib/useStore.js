import { useCallback, useEffect, useMemo, useState } from 'react'
import { CATEGORIES } from '../data/products'
import {
  getCategories,
  getOrderConfirmation,
  getProductBySlug,
  getProducts,
  getStripeCheckoutStatus,
  lookupOrder,
} from './storeApi'

/** 分类：先以本地展示资料渲染，API 返回后只用数据库里的 slug / name / 排序覆盖文字。 */
export function useStoreCategories() {
  const [categories, setCategories] = useState(() =>
    CATEGORIES.filter((category) => ['akoya', 'tahitian', 'aobai', 'freshwater'].includes(category.slug)),
  )

  useEffect(() => {
    const controller = new AbortController()
    getCategories({ signal: controller.signal })
      .then((rows) => {
        if (!controller.signal.aborted && rows.length) setCategories(rows)
      })
      .catch(() => {
        // 分类展示保留本地视觉资料，商品页仍会明确提示 API 错误
      })
    return () => controller.abort()
  }, [])

  return categories
}

/** 商品列表：返回 data / loading / error / reload，供页面展示加载、错误和空状态。 */
export function useStoreProducts(params = {}) {
  const key = useMemo(() => JSON.stringify(params), [params])
  const [attempt, setAttempt] = useState(0)
  const currentKey = `${key}:${attempt}`
  const [state, setState] = useState({ key: null, data: [], error: null })

  const reload = useCallback(() => setAttempt((value) => value + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    getProducts(params, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState({ key: currentKey, data, error: null })
      })
      .catch((error) => {
        if (error?.name !== 'AbortError' && !controller.signal.aborted) {
          setState({ key: currentKey, data: [], error })
        }
      })
    return () => controller.abort()
    // currentKey 已包含 params 的稳定序列化结果
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey])

  const fresh = state.key === currentKey
  return {
    data: fresh ? state.data : [],
    loading: !fresh,
    error: fresh ? state.error : null,
    reload,
  }
}

/** 商品详情：slug 变化时重新读取，404 视为 missing。 */
export function useStoreProduct(slug) {
  const [attempt, setAttempt] = useState(0)
  const currentKey = `${slug || ''}:${attempt}`
  const [state, setState] = useState({ key: null, data: null, error: null })
  const reload = useCallback(() => setAttempt((value) => value + 1), [])

  useEffect(() => {
    if (!slug) return undefined
    const controller = new AbortController()
    getProductBySlug(slug, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState({ key: currentKey, data, error: null })
      })
      .catch((error) => {
        if (error?.name !== 'AbortError' && !controller.signal.aborted) {
          setState({ key: currentKey, data: null, error })
        }
      })
    return () => controller.abort()
  }, [slug, currentKey])

  const fresh = state.key === currentKey
  return {
    data: fresh ? state.data : null,
    loading: Boolean(slug) && !fresh,
    error: fresh ? state.error : null,
    missing: !slug || (fresh && !state.data && !state.error),
    reload,
  }
}

/** P6 订单确认：仅凭下单响应中的一次性 token 查询，不暴露按订单号猜单的入口。 */
export function useOrderConfirmation(token) {
  const [attempt, setAttempt] = useState(0)
  const currentKey = `${token || ''}:${attempt}`
  const [state, setState] = useState({ key: null, data: null, error: null })
  const reload = useCallback(() => setAttempt((value) => value + 1), [])

  useEffect(() => {
    if (!token) return undefined
    const controller = new AbortController()
    getOrderConfirmation(token, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState({ key: currentKey, data, error: null })
      })
      .catch((error) => {
        if (error?.name !== 'AbortError' && !controller.signal.aborted) {
          setState({ key: currentKey, data: null, error })
        }
      })
    return () => controller.abort()
  }, [token, currentKey])

  const fresh = state.key === currentKey
  return {
    data: fresh ? state.data : null,
    loading: Boolean(token) && !fresh,
    error: fresh ? state.error : null,
    missing: !token || (fresh && !state.data && !state.error),
    reload,
  }
}

/** P7 订单查询：只在用户提交订单号 + 邮箱后发起请求，不自动枚举。 */
/** P8：Stripe 付款状态，按间隔轮询；Webhook 到帐后前端状态会自动更新。 */
export function useStripeCheckout(token, { intervalMs = 8000 } = {}) {
  const [state, setState] = useState({ data: null, error: null })
  const tokenValue = token || ''

  useEffect(() => {
    if (!tokenValue) return undefined
    let active = true
    const controller = new AbortController()
    const load = () =>
      getStripeCheckoutStatus(tokenValue, { signal: controller.signal })
        .then((data) => {
          if (active) setState({ data, error: null })
        })
        .catch((error) => {
          if (active && error?.name !== 'AbortError') setState({ data: null, error })
        })

    load()
    const timer = setInterval(load, intervalMs)
    return () => {
      active = false
      controller.abort()
      clearInterval(timer)
    }
  }, [tokenValue, intervalMs])

  return state
}

export function useOrderLookup() {
  const [submitted, setSubmitted] = useState(null)
  const [state, setState] = useState({ data: null, error: null })

  const search = useCallback((nextOrderNumber, nextEmail) => {
    setState({ data: null, error: null })
    setSubmitted({ orderNumber: nextOrderNumber, email: nextEmail })
  }, [])

  useEffect(() => {
    if (!submitted?.orderNumber || !submitted?.email) return undefined
    const controller = new AbortController()
    lookupOrder(submitted.orderNumber, submitted.email, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState({ data, error: null })
      })
      .catch((error) => {
        if (error?.name !== 'AbortError' && !controller.signal.aborted) {
          setState({ data: null, error })
        }
      })
    return () => controller.abort()
  }, [submitted])

  return { data: state.data, error: state.error, search, submitted }
}
