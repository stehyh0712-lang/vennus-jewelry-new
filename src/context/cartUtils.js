// 展示价如 '$366' / '—'，仅购物车小计需要数字，无法解析时按 0 处理
export function priceToNumber(price) {
  if (typeof price !== 'string') return 0
  const n = Number.parseFloat(price.replace(/[^0-9.]/g, ''))
  return Number.isFinite(n) ? n : 0
}

export function formatPrice(value) {
  return `$${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
}
