import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { ConfigService } from '@nestjs/config'
import { AppModule } from './app.module'
import { Env, validateEnv } from './config/env'

async function bootstrap() {
  // 启动即校验环境变量；缺失 JWT 密钥会明确失败，禁止使用硬编码默认值上线
  const env: Env = validateEnv()

  // rawBody 仅用于 Stripe Webhook 签名校验；Nest 会把它挂到 req.rawBody，不影响其他 JSON 路由。
  const app = await NestFactory.create(AppModule, { rawBody: true })

  const prefix = env.API_PREFIX
  app.setGlobalPrefix(prefix)

  // CORS 白名单：仅允许授权前端域名
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      if (!origin || env.corsOrigins.includes(origin)) {
        callback(null, true)
      } else {
        callback(new Error(`Origin ${origin} is not allowed by CORS`))
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-admin-client'],
  })

  const config = app.get(ConfigService)
  const port = config.get<number>('PORT') ?? env.PORT
  await app.listen(port)
  // eslint-disable-next-line no-console
  console.log(`Vennus API listening on http://localhost:${port}/${prefix}`)
}

void bootstrap()
