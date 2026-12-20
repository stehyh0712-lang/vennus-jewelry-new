import { HttpStatus } from '@nestjs/common'
import type { NestExpressApplication } from '@nestjs/platform-express'
import type { NextFunction, Request, Response } from 'express'
import type { Env } from '../config/env'

/** 开发环境允许的本机主机名；生产环境绝不使用这张表。 */
const DEV_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/** 只接受形态规范的 http/https URL，并统一序列化为标准 origin。 */
export function normalizeOrigin(value: string): string {
  try {
    const parsed = new URL(value.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return parsed.origin
  } catch {
    return ''
  }
}

/** 从 Host / RENDER_EXTERNAL_HOSTNAME 提取纯主机名，忽略副本与空白。 */
function normalizeHost(value: string | string[] | undefined): string {
  if (!value) return ''
  const raw = String(Array.isArray(value) ? value[0] : value)
    .split(',')[0]
    .trim()
    .toLowerCase()
  if (!raw || /[\s@/\\]/.test(raw)) return ''
  return raw
}

/**
 * P13.5-A：严格同源判定。
 * - 生产环境只信任 RENDER_EXTERNAL_HOSTNAME（Render 自动注入）或显式配置的白名单主机；
 *   绝不因为 Host 可控就把任意主机当成同源。
 * - Origin 必须与 URL 标准序列化结果逐字节相等，拒绝 userinfo / 路径 / 尾斜杠 /
 *   默认端口以外的异常端口 / 大小写漂移。
 * - 不读取 X-Forwarded-Host / X-Forwarded-Proto；代理头不参与信任决策。
 * - 开发环境仅允许 localhost/127.0.0.1 本机同源，规则不会外溢到生产。
 */
export function isStrictSameOrigin(
  req: Request,
  origin: string,
  trustedProdHosts: ReadonlySet<string>,
  isProd: boolean,
): boolean {
  const normalized = normalizeOrigin(origin)
  // 大小写、userinfo、路径、尾斜杠、异常端口都会导致原始值与标准 origin 不同。
  if (!normalized || normalized !== origin) return false

  const parsed = new URL(normalized)
  const host = normalizeHost(req.headers.host)
  if (!host || host !== parsed.host.toLowerCase()) return false

  if (isProd) return trustedProdHosts.has(host)

  const hostname = parsed.hostname.toLowerCase()
  return DEV_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost')
}

export function configureSameOriginCors(app: NestExpressApplication, env: Env): void {
  const allowedOrigins = new Set(env.corsOrigins.map(normalizeOrigin).filter(Boolean))
  const renderHost = normalizeHost(env.RENDER_EXTERNAL_HOSTNAME)
  // Render 域名优先；未注入时才退回显式白名单中的主机。
  const trustedProdHosts = new Set<string>(
    renderHost
      ? [renderHost]
      : [...allowedOrigins].map((origin) => new URL(origin).host.toLowerCase()),
  )
  const methods = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS']
  const allowedHeaders = ['Content-Type', 'Authorization', 'x-admin-client']

  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin
    // 无 Origin 的服务端请求（健康检查、curl、Webhook）保持原有行为。
    if (!origin) return next()

    const rawOrigin = Array.isArray(origin) ? origin[0] : origin
    const isProd = process.env.NODE_ENV === 'production'
    const host = normalizeHost(req.headers.host)
    const hostTrusted = !isProd || (!!host && trustedProdHosts.has(host))
    const allowed =
      hostTrusted &&
      (isStrictSameOrigin(req, rawOrigin, trustedProdHosts, isProd) ||
        allowedOrigins.has(rawOrigin))

    if (!allowed) {
      res.status(HttpStatus.FORBIDDEN).json({
        statusCode: HttpStatus.FORBIDDEN,
        message: 'Origin not allowed',
        error: 'Forbidden',
      })
      return
    }

    res.setHeader('Access-Control-Allow-Origin', rawOrigin)
    res.setHeader('Access-Control-Allow-Credentials', 'true')
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Methods', methods.join(', '))
    res.setHeader('Access-Control-Allow-Headers', allowedHeaders.join(', '))
    res.setHeader('Access-Control-Max-Age', '86400')

    if (req.method === 'OPTIONS') {
      res.status(HttpStatus.NO_CONTENT).end()
      return
    }
    next()
  })
}
