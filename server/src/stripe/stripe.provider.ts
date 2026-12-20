import { Injectable, ServiceUnavailableException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import Stripe from 'stripe'

/** Stripe SDK 封装：无密钥时明确禁用，绝不伪造客户端或伪造支付成功。 */
@Injectable()
export class StripeProvider {
  private client: Stripe | null = null

  constructor(private readonly config: ConfigService) {
    const key = this.config.get<string>('STRIPE_SECRET_KEY')
    if (key) {
      this.client = new Stripe(key)
    }
  }

  get configured(): boolean {
    return this.client !== null
  }

  getClient(): Stripe {
    if (!this.client) {
      throw new ServiceUnavailableException(
        'Stripe is not configured. Set STRIPE_SECRET_KEY to enable online checkout.',
      )
    }
    return this.client
  }

  getWebhookSecret(): string {
    const secret = this.config.get<string>('STRIPE_WEBHOOK_SECRET')
    if (!secret) {
      throw new ServiceUnavailableException(
        'Stripe webhook is not configured. Set STRIPE_WEBHOOK_SECRET.',
      )
    }
    return secret
  }

  mode(): 'test' | 'live' {
    return this.config.get<'test' | 'live'>('STRIPE_MODE') ?? 'test'
  }

  /**
   * 确认页靠 ?token= 查询订单，因此无论是否配置自定义 URL 都必须附加 token。
   * 配置值保留原有 query（如 utm），只覆盖 token / cancelled。
   */
  private returnUrl(
    configured: string | undefined,
    path: string,
    token: string,
    extra?: Record<string, string>,
  ): string {
    const origin = this.config.get<string[]>('corsOrigins')?.[0] ?? 'http://localhost:5173'
    const raw = configured || `${origin.replace(/\/$/, '')}${path}`
    const url = new URL(raw)
    url.searchParams.set('token', token)
    if (extra) {
      for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value)
    }
    return url.toString()
  }

  // P13.3：默认回跳改为同源根路径，不再写死 GitHub Pages 项目子路径。
  // 正式域名尚未创建，这里只保留相对路径；绝对地址由 STRIPE_SUCCESS_URL /
  // STRIPE_CANCEL_URL 或 CORS_ORIGINS[0] 在运行时提供，不虚构生产域名。
  successUrl(token: string): string {
    return this.returnUrl(
      this.config.get<string>('STRIPE_SUCCESS_URL'),
      '/order-confirmation',
      token,
    )
  }

  cancelUrl(token: string): string {
    return this.returnUrl(
      this.config.get<string>('STRIPE_CANCEL_URL'),
      '/order-confirmation',
      token,
      { cancelled: '1' },
    )
  }
}
