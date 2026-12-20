import { Injectable, NotImplementedException } from '@nestjs/common'
import {
  CaptureResult,
  CreatePaymentInput,
  CreatePaymentResult,
  PaymentProvider,
  VerifiedWebhook,
} from './payment-provider.interface'

/**
 * P7 明确不接入 PayPal API / Webhook。
 * 保留此适配层骨架只为说明边界：所有方法继续抛 501。
 * 真实收款由管理员在 PayPal Personal 后台手工创建 Invoice 并在本系统人工核验。
 */
@Injectable()
export class PayPalProvider implements PaymentProvider {
  readonly name = 'paypal'

  async createPayment(_input: CreatePaymentInput): Promise<CreatePaymentResult> {
    throw new NotImplementedException('PayPal automated checkout is intentionally disabled')
  }

  async capture(_providerPaymentId: string): Promise<CaptureResult> {
    throw new NotImplementedException('PayPal capture is intentionally disabled')
  }

  async verifyWebhook(
    _rawBody: string,
    _headers: Record<string, string | string[] | undefined>,
  ): Promise<VerifiedWebhook> {
    throw new NotImplementedException('PayPal webhook verification is intentionally disabled')
  }
}
