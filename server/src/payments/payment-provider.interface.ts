/**
 * 支付提供商抽象接口。
 * 任何实现都必须由真实支付网关的回调驱动状态变更，禁止本地伪造成功。
 */
export interface CreatePaymentInput {
  orderId: string
  amountMinor: number
  currency: string
  description?: string
}

export interface CreatePaymentResult {
  providerPaymentId: string
  approveUrl: string
}

export interface CaptureResult {
  captured: boolean
  amountMinor: number
  currency: string
}

export interface VerifiedWebhook {
  eventId: string
  type: string
  orderId: string | null
  status: 'PAID' | 'FAILED' | 'IGNORED'
}

export interface PaymentProvider {
  readonly name: string
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>
  capture(providerPaymentId: string): Promise<CaptureResult>
  verifyWebhook(rawBody: string, headers: Record<string, string | string[] | undefined>): Promise<VerifiedWebhook>
}
