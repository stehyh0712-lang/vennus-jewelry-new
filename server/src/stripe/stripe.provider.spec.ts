import { ConfigService } from '@nestjs/config'
import { StripeProvider } from './stripe.provider'

/** 用最小 ConfigService 替身覆盖 get，专注验证 returnUrl 的 token 附加逻辑。 */
function makeProvider(values: Record<string, unknown>): StripeProvider {
  const config = {
    get: (key: string) => values[key],
  } as unknown as ConfigService
  return new StripeProvider(config)
}

describe('StripeProvider return URLs', () => {
  it('appends token to configured success URL', () => {
    const provider = makeProvider({
      STRIPE_SUCCESS_URL: 'https://stehyh0712-lang.github.io/vennus-jewelry-new/order-confirmation',
      corsOrigins: ['http://localhost:5173'],
    })
    const url = new URL(provider.successUrl('tok_abc'))
    expect(url.pathname).toBe('/vennus-jewelry-new/order-confirmation')
    expect(url.searchParams.get('token')).toBe('tok_abc')
  })

  it('preserves existing query params on configured success URL', () => {
    const provider = makeProvider({
      STRIPE_SUCCESS_URL: 'https://shop.example.com/order-confirmation?utm=mail',
      corsOrigins: ['http://localhost:5173'],
    })
    const url = new URL(provider.successUrl('tok_xyz'))
    expect(url.searchParams.get('utm')).toBe('mail')
    expect(url.searchParams.get('token')).toBe('tok_xyz')
  })

  it('appends token and cancelled flag to configured cancel URL', () => {
    const provider = makeProvider({
      STRIPE_CANCEL_URL: 'https://shop.example.com/order-confirmation',
      corsOrigins: ['http://localhost:5173'],
    })
    const url = new URL(provider.cancelUrl('tok_cancel'))
    expect(url.searchParams.get('token')).toBe('tok_cancel')
    expect(url.searchParams.get('cancelled')).toBe('1')
  })

  it('falls back to first CORS origin with basename when not configured', () => {
    const provider = makeProvider({
      corsOrigins: ['https://stehyh0712-lang.github.io', 'http://localhost:5173'],
    })
    const url = new URL(provider.successUrl('tok_fallback'))
    expect(url.origin).toBe('https://stehyh0712-lang.github.io')
    expect(url.pathname).toBe('/vennus-jewelry-new/order-confirmation')
    expect(url.searchParams.get('token')).toBe('tok_fallback')
  })

  it('uses localhost default when no CORS origins are set', () => {
    const provider = makeProvider({ corsOrigins: [] })
    const url = new URL(provider.cancelUrl('tok_default'))
    expect(url.origin).toBe('http://localhost:5173')
    expect(url.searchParams.get('cancelled')).toBe('1')
  })
})
