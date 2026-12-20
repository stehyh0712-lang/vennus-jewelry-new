import { useCallback, useEffect, useMemo, useState } from 'react'
import CartContext from './cartStore'
import { priceToNumber } from './cartUtils'

const STORAGE_KEY = 'vennus-cart-v1'

function readStorage() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { items: [], open: false }
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return { items: [], open: false }
    return { items: parsed, open: false }
  } catch {
    return { items: [], open: false }
  }
}

export function CartProvider({ children }) {
  const [items, setItems] = useState(() => readStorage().items)
  const [open, setOpen] = useState(false)
  const [justAdded, setJustAdded] = useState(null)

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
    } catch {
      // 隐私模式下 localStorage 不可写：购物车仍在内存中正常工作
    }
  }, [items])

  const addItem = useCallback((product) => {
    setItems((prev) => {
      const found = prev.find((i) => i.slug === product.slug)
      if (found) {
        return prev.map((i) =>
          i.slug === product.slug ? { ...i, qty: i.qty + 1 } : i
        )
      }
      return [
        ...prev,
        {
          // P6：数据库商品 id 用于真实下单；slug 保留用于详情路由与旧购物车兼容。
          id: product.id || product.slug,
          slug: product.slug,
          name: product.name,
          image: product.image,
          price: product.price,
          qty: 1,
        },
      ]
    })
    setJustAdded(product.slug)
    setOpen(true)
  }, [])

  const removeItem = useCallback((slug) => {
    setItems((prev) => prev.filter((i) => i.slug !== slug))
  }, [])

  const changeQty = useCallback((slug, delta) => {
    setItems((prev) =>
      prev
        .map((i) =>
          i.slug === slug ? { ...i, qty: Math.max(0, i.qty + delta) } : i
        )
        .filter((i) => i.qty > 0)
    )
  }, [])

  const clearCart = useCallback(() => setItems([]), [])

  const count = useMemo(() => items.reduce((sum, i) => sum + i.qty, 0), [items])
  const subtotal = useMemo(
    () => items.reduce((sum, i) => sum + priceToNumber(i.price) * i.qty, 0),
    [items]
  )

  const value = useMemo(
    () => ({
      items,
      open,
      count,
      subtotal,
      justAdded,
      openCart: () => setOpen(true),
      closeCart: () => setOpen(false),
      addItem,
      removeItem,
      changeQty,
      clearCart,
      clearJustAdded: () => setJustAdded(null),
    }),
    [items, open, count, subtotal, justAdded, addItem, removeItem, changeQty, clearCart]
  )

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}
