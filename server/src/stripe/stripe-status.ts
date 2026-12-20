import type {
  FulfillmentStatus,
  InvoiceStatus,
  PaymentStatus,
  PaymentVerificationStatus,
  RefundStatus,
} from '@prisma/client'

/** P8：Stripe Checkout 的消费者/后台统一展示状态；只由服务端真实字段派生。 */
export type CheckoutDisplayStatus =
  | 'AWAITING_PAYMENT'
  | 'CHECKOUT_READY'
  | 'PAID'
  | 'PAYMENT_FAILED'
  | 'CANCELLED'
  | 'REFUND_PENDING'
  | 'REFUNDED'

export interface CheckoutStateInput {
  paymentStatus: PaymentStatus
  fulfillmentStatus: FulfillmentStatus
  invoiceStatus: InvoiceStatus
  verificationStatus: PaymentVerificationStatus
  refundStatus: RefundStatus
}

export function toCheckoutDisplayStatus(state: CheckoutStateInput): CheckoutDisplayStatus {
  if (state.refundStatus === 'COMPLETED') return 'REFUNDED'
  if (
    state.refundStatus === 'REQUESTED' ||
    state.refundStatus === 'PROCESSING' ||
    state.refundStatus === 'FAILED'
  ) {
    return 'REFUND_PENDING'
  }
  if (state.fulfillmentStatus === 'CANCELLED') return 'CANCELLED'
  if (state.paymentStatus === 'PAID') return 'PAID'
  if (state.paymentStatus === 'FAILED' || state.verificationStatus === 'MISMATCH') {
    return 'PAYMENT_FAILED'
  }
  if (state.invoiceStatus === 'CREATED' || state.invoiceStatus === 'SENT') {
    return 'CHECKOUT_READY'
  }
  return 'AWAITING_PAYMENT'
}

/**
 * 只返回 Stripe 官方域名下的 Checkout URL，且仅在未付款/未取消/未退款时可见。
 * 不校验链接真实性（由 Stripe 验签保证），仅防止把任意外链当付款入口。
 */
export function publicCheckoutUrl(
  state: CheckoutStateInput & { stripeCheckoutUrl: string | null },
): string | null {
  if (state.paymentStatus === 'PAID' || state.paymentStatus === 'REFUNDED') return null
  if (state.fulfillmentStatus === 'CANCELLED') return null
  if (state.verificationStatus === 'MISMATCH') return null
  if (state.invoiceStatus !== 'CREATED' && state.invoiceStatus !== 'SENT') return null

  const raw = state.stripeCheckoutUrl
  if (!raw) return null
  try {
    const url = new URL(raw)
    const host = url.hostname.toLowerCase()
    if (url.protocol !== 'https:') return null
    if (host !== 'checkout.stripe.com' && !host.endsWith('.stripe.com')) return null
    return raw
  } catch {
    return null
  }
}
