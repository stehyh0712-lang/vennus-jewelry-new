import { z } from 'zod'

/**
 * 环境变量校验：服务启动时执行。
 * - JWT 密钥必须从环境变量读取，禁止硬编码。
 * - 开发环境允许使用弱占位值，生产环境强制强随机密钥与真实 CORS 白名单。
 * - 数据库缺失时服务仍可启动（健康检查如实报告 database: down），便于无数据库环境下的骨架验证。
 */
const isProd = process.env.NODE_ENV === 'production'

const urlSchema = z.string().url()

const corsSchema = z
  .string()
  .min(1)
  .refine((v) => v.split(',').every((s) => s.trim().length > 0), {
    message: 'CORS_ORIGINS 只能是逗号分隔的非空 URL 列表',
  })

const base = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().max(65535).default(3000),
  API_PREFIX: z.string().min(1).default('api'),
  DATABASE_URL: z.string().optional(),
  JWT_ACCESS_SECRET: z.string().min(1),
  JWT_REFRESH_SECRET: z.string().min(1),
  JWT_ACCESS_TTL: z.string().min(1).default('15m'),
  JWT_REFRESH_TTL: z.string().min(1).default('7d'),
  CORS_ORIGINS: corsSchema.default('http://localhost:5173'),
  // Render 自动注入的外部主机名；生产环境同源判定的首选依据，无需手工填写。
  RENDER_EXTERNAL_HOSTNAME: z.string().optional(),
  // 本地文件系统上传开关：生产环境另有硬性拒绝逻辑，不能靠此开关放行。
  LOCAL_UPLOADS_ENABLED: z.enum(['true', 'false']).default('false'),
  PAYPAL_CLIENT_ID: z.string().optional(),
  PAYPAL_CLIENT_SECRET: z.string().optional(),
  PAYPAL_WEBHOOK_ID: z.string().optional(),
  PAYPAL_ENV: z.enum(['sandbox', 'live']).default('sandbox'),
  // P8：Stripe Checkout。密钥缺失时支付接口明确禁用，不伪造数据。
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  // 空字符串视为未配置（.env 里留空的常见写法），避免 Zod url() 直接拒绝导致启动失败
  STRIPE_SUCCESS_URL: z.union([z.string().url(), z.literal('')]).optional(),
  STRIPE_CANCEL_URL: z.union([z.string().url(), z.literal('')]).optional(),
  STRIPE_MODE: z.enum(['test', 'live']).default('test'),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET: z.string().optional(),
  R2_PUBLIC_BASE_URL: z.string().optional(),
})

export type Env = z.infer<typeof base> & { corsOrigins: string[] }

export function validateEnv(raw: Record<string, unknown> = process.env): Env {
  const parsed = base.safeParse(raw)

  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`环境变量校验失败: ${issues}`)
  }

  const env = parsed.data

  if (env.DATABASE_URL) {
    const urlCheck = urlSchema.safeParse(env.DATABASE_URL)
    if (!urlCheck.success) throw new Error('DATABASE_URL 格式无效')
  }

  if (isProd) {
    const isStrong = (s: string) => s.length >= 32 && !/replace|example|changeme|weak/i.test(s)
    if (!isStrong(env.JWT_ACCESS_SECRET) || !isStrong(env.JWT_REFRESH_SECRET)) {
      throw new Error('生产环境必须配置强随机的 JWT_ACCESS_SECRET 与 JWT_REFRESH_SECRET（至少 32 字符）')
    }
    if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      throw new Error('JWT access 与 refresh 密钥必须不同')
    }
  }

  // 白名单统一序列化：去掉尾斜杠、统一大小写、剔除非法协议，避免配置漂移导致意外匹配失败。
  const corsOrigins = [
    ...new Set(
      env.CORS_ORIGINS.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((value) => {
          try {
            const url = new URL(value)
            if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
            return url.origin
          } catch {
            return ''
          }
        })
        .filter(Boolean),
    ),
  ]

  if (isProd && corsOrigins.includes('http://localhost:5173') && corsOrigins.length === 1) {
    throw new Error('生产环境 CORS_ORIGINS 不能只包含 localhost')
  }

  if (
    isProd &&
    !env.RENDER_EXTERNAL_HOSTNAME &&
    !corsOrigins.some((origin) => !/localhost|127\.0\.0\.1/.test(origin))
  ) {
    throw new Error('生产环境必须注入 RENDER_EXTERNAL_HOSTNAME 或配置非本机 CORS_ORIGINS')
  }

  return { ...env, corsOrigins }
}
