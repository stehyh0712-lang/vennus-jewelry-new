/**
 * 极简 Cookie 工具：不引入额外依赖。
 * 仅用于管理后台 refresh token，不接触任何支付或第三方服务。
 */

export const REFRESH_COOKIE_NAME = 'vennus_admin_refresh'
export const ADMIN_CLIENT_HEADER = 'x-admin-client'
export const ADMIN_CLIENT_VALUE = 'vennus-admin'

type CookieOptions = {
  httpOnly?: boolean
  secure?: boolean
  sameSite?: 'strict' | 'lax' | 'none'
  path?: string
  maxAge?: number
}

export function parseCookieHeader(header?: string): Record<string, string> {
  const result: Record<string, string> = {}
  if (!header) return result

  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const key = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (key) result[key] = decodeURIComponent(value)
  }
  return result
}

export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  const parts = [`${name}=${encodeURIComponent(value)}`]

  if (options.httpOnly !== false) parts.push('HttpOnly')
  if (options.secure) parts.push('Secure')
  if (options.sameSite) {
    const map = { strict: 'Strict', lax: 'Lax', none: 'None' } as const
    parts.push(`SameSite=${map[options.sameSite]}`)
  }
  if (options.path) parts.push(`Path=${options.path}`)
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`)

  return parts.join('; ')
}

export function parseTtlMs(ttl: string): number {
  const match = /^(\d+)([smhd])$/.exec(ttl.trim())
  if (!match) throw new Error(`Unsupported TTL format: ${ttl}`)
  const value = Number(match[1])
  const unitMs = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] as 's' | 'm' | 'h' | 'd']
  return value * unitMs
}
