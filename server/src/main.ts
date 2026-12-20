import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { ConfigService } from '@nestjs/config'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { AppModule } from './app.module'
import { Env, validateEnv } from './config/env'
import { configureSameOriginCors } from './common/same-origin-cors'
import { configureSpa } from './common/spa-static'

async function bootstrap() {
  // 启动即校验环境变量；缺失 JWT 密钥会明确失败，禁止使用硬编码默认值上线
  const env: Env = validateEnv()

  // rawBody 仅用于 Stripe Webhook 签名校验；Nest 会把它挂到 req.rawBody，不影响其他 JSON 路由。
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true })

  const prefix = env.API_PREFIX
  app.setGlobalPrefix(prefix)

  configureSameOriginCors(app, env)
  configureSpa(app)

  const config = app.get(ConfigService)
  const port = config.get<number>('PORT') ?? env.PORT
  await app.listen(port)
  // eslint-disable-next-line no-console
  console.log(`Vennus API listening on http://localhost:${port}/${prefix}`)
}

void bootstrap()
