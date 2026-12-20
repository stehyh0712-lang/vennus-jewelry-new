import type {
  FulfillmentStatus,
  InvoiceStatus,
  PaymentStatus,
  PaymentVerificationStatus,
  RefundStatus,
} from '@prisma/client'

/**
 * P7 后台/前台统一支付状态。
 * 只由真实业务字段派生，不提供前端直接改状态的入口。
 */
export type PaymentDisplayStatus =
  | 'AWAITING_PAYMENT'
  | 'INVOICE_CREATED'
  | 'INVOICE_SENT'
  | 'PAID'
  | 'PAYMENT_MISMATCH'
  | 'CANCELLED'
  | 'REFUND_PENDING'
  | 'REFUNDED'

export interface PaymentStateInput {
  paymentStatus: PaymentStatus
  fulfillmentStatus: FulfillmentStatus
  invoiceStatus: InvoiceStatus
  verificationStatus: PaymentVerificationStatus
  refundStatus: RefundStatus
}

export function toPaymentDisplayStatus(state: PaymentStateInput): PaymentDisplayStatus {
  if (state.refundStatus === 'COMPLETED') return 'REFUNDED'
  if (
    state.refundStatus === 'REQUESTED' ||
    state.refundStatus === 'PROCESSING' ||
    state.refundStatus === 'FAILED'
  ) {
    return 'REFUND_PENDING'
  }
  if (state.fulfillmentStatus === 'CANCELLED') return 'CANCELLED'
  if (state.verificationStatus === 'MISMATCH') return 'PAYMENT_MISMATCH'
  if (state.paymentStatus === 'PAID') return 'PAID'
  if (state.invoiceStatus === 'SENT') return 'INVOICE_SENT'
  if (state.invoiceStatus === 'CREATED') return 'INVOICE_CREATED'
  return 'AWAITING_PAYMENT'
}

/** 只有管理员录入的 Invoice 已标记 SENT/PAID，才允许消费者看到付款链接。 */
export function publicInvoiceUrl(
  state: PaymentStateInput & { invoiceUrl: string | null },
): string | null {
  if (state.invoiceStatus !== 'SENT' && state.invoiceStatus !== 'PAID') return null
  // 取消、退款或金额争议中的订单不再展示付款链接，避免误导客户重复付款。
  if (
    state.fulfillmentStatus === 'CANCELLED' ||
    state.paymentStatus === 'REFUNDED' ||
    state.verificationStatus === 'MISMATCH'
  ) {
    return null
  }
  return isPaypalInvoiceUrl(state.invoiceUrl) ? state.invoiceUrl : null
}

const PAYPAL_HOSTS = new Set(['paypal.com', 'www.paypal.com', 'paypal.ca', 'www.paypal.ca'])

/** 防止把任意外部链接当作 PayPal Invoice；不验证链接真实性，只做格式约束。 */
export function isPaypalInvoiceUrl(value: string | null | undefined): value is string {
  if (!value) return false
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      PAYPAL_HOSTS.has(url.hostname.toLowerCase()) &&
      url.pathname.toLowerCase().includes('/invoice')
    )
  } catch {
    return false
  }
}

export function isInvoiceNumber(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{3,99}$/.test(value)
}

export function isPaypalTransactionId(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9-]{7,39}$/.test(value)
}
