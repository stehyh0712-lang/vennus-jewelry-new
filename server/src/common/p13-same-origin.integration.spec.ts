import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Put,
  type INestApplication,
} from '@nestjs/common'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import type { Env } from '../config/env'
import { AuthController } from '../auth/auth.controller'
import { AuthService } from '../auth/auth.service'
import { LoginThrottleService } from '../auth/login-throttle.service'
import { AuditService } from '../audit/audit.service'
import { configureSameOriginCors, normalizeOrigin } from './same-origin-cors'
import { configureSpa } from './spa-static'

@Controller('health')
class ProbeController {
  @Get()
  check() {
    return { status: 'ok', database: { connected: false } }
  }

  @Post('echo')
  @HttpCode(200)
  echo(@Body() body: unknown) {
    return { received: body }
  }

  @Put('echo')
  update(@Body() body: unknown) {
    return { received: body }
  }

  @Patch('echo')
  patch(@Body() body: unknown) {
    return { received: body }
  }

  @Delete('echo')
  remove() {
    return { ok: true }
  }
}

const testEnv = {
  API_PREFIX: 'api',
  corsOrigins: ['https://allowed.example.com'],
  RENDER_EXTERNAL_HOSTNAME: 'prod-service.onrender.com',
} as Env

describe('P13.5-A same-origin hardening', () => {
  let app: NestExpressApplication
  const originalNodeEnv = process.env.NODE_ENV
  const prodHost = 'prod-service.onrender.com'
  const prodOrigin = `https://${prodHost}`

  beforeAll(async () => {
    process.env.NODE_ENV = 'test'
    const moduleRef = await Test.createTestingModule({
      controllers: [ProbeController],
    }).compile()
    app = moduleRef.createNestApplication<NestExpressApplication>()
    app.setGlobalPrefix('api')
    configureSameOriginCors(app, testEnv)
    configureSpa(app)
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = originalNodeEnv
  })

  const asProd = async () => {
    process.env.NODE_ENV = 'production'
  }
  const asDev = async () => {
    process.env.NODE_ENV = 'test'
  }

  it('serves React index.html for SPA routes and isolates API', async () => {
    for (const path of ['/', '/shop', '/admin/login', '/order-confirmation']) {
      const response = await request(app.getHttpServer()).get(path).expect(200)
      expect(response.headers['content-type']).toMatch(/text\/html/)
      expect(response.text).toContain('<div id="root">')
    }
    const api = await request(app.getHttpServer()).get('/api/no-such-route').expect(404)
    expect(api.headers['content-type']).toMatch(/application\/json/)
    expect(api.text).not.toContain('<div id="root">')
    const missingAsset = await request(app.getHttpServer()).get('/assets/nope.js').expect(404)
    expect(missingAsset.text).not.toContain('<div id="root">')
  })

  it('allows local development localhost origin for GET/POST/PUT/PATCH/DELETE', async () => {
    await asDev()
    const origin = 'http://localhost:5173'
    const host = 'localhost:5173'
    const get = await request(app.getHttpServer())
      .get('/api/health')
      .set('Host', host)
      .set('Origin', origin)
      .expect(200)
    expect(get.headers['access-control-allow-origin']).toBe(origin)
    for (const method of ['post', 'put', 'patch'] as const) {
      const response = await request(app.getHttpServer())[method]('/api/health/echo')
        .set('Host', host)
        .set('Origin', origin)
        .send({ method })
        .expect(200)
      expect(response.headers['access-control-allow-origin']).toBe(origin)
    }
    const del = await request(app.getHttpServer())
      .delete('/api/health/echo')
      .set('Host', host)
      .set('Origin', origin)
      .expect(200)
    expect(del.headers['access-control-allow-origin']).toBe(origin)
  })

  it('allows the official Render hostname as same-origin in production', async () => {
    await asProd()
    try {
      const response = await request(app.getHttpServer())
        .post('/api/health/echo')
        .set('Host', prodHost)
        .set('Origin', prodOrigin)
        .send({ ok: true })
        .expect(200)
      expect(response.headers['access-control-allow-origin']).toBe(prodOrigin)
    } finally {
      await asDev()
    }
  })

  it('rejects a malicious Host even when Origin claims the official domain', async () => {
    await asProd()
    try {
      await request(app.getHttpServer())
        .post('/api/health/echo')
        .set('Host', 'evil.example.com')
        .set('Origin', prodOrigin)
        .send({})
        .expect(403)
    } finally {
      await asDev()
    }
  })

  it('rejects malicious Host and Origin together (no arbitrary onrender.com subdomain)', async () => {
    await asProd()
    try {
      await request(app.getHttpServer())
        .post('/api/health/echo')
        .set('Host', 'attacker.onrender.com')
        .set('Origin', 'https://attacker.onrender.com')
        .send({})
        .expect(403)
    } finally {
      await asDev()
    }
  })

  it('allows explicitly configured cross-origin origin but rejects unauthorised ones', async () => {
    await asProd()
    try {
      const allowed = await request(app.getHttpServer())
        .get('/api/health')
        .set('Host', prodHost)
        .set('Origin', 'https://allowed.example.com')
        .expect(200)
      expect(allowed.headers['access-control-allow-origin']).toBe('https://allowed.example.com')
      const denied = await request(app.getHttpServer())
        .post('/api/health/echo')
        .set('Host', prodHost)
        .set('Origin', 'https://evil.example.com')
        .send({})
        .expect(403)
      expect(denied.headers['access-control-allow-origin']).toBeUndefined()
    } finally {
      await asDev()
    }
  })

  it('rejects userinfo, path, trailing slash, uppercase host and abnormal port Origins', async () => {
    await asProd()
    try {
      const badOrigins = [
        `https://evil.com@${prodHost}`,
        `${prodOrigin}/orders`,
        `${prodOrigin}/`,
        'https://PROD-SERVICE.onrender.com',
        `${prodOrigin}:8443`,
        'null',
      ]
      for (const origin of badOrigins) {
        const response = await request(app.getHttpServer())
          .post('/api/health/echo')
          .set('Host', prodHost)
          .set('Origin', origin)
          .send({})
          .expect(403)
        expect(response.headers['access-control-allow-origin']).toBeUndefined()
      }
    } finally {
      await asDev()
    }
  })

  it('ignores forged X-Forwarded-Host / X-Forwarded-Proto headers', async () => {
    await asProd()
    try {
      await request(app.getHttpServer())
        .post('/api/health/echo')
        .set('Host', prodHost)
        .set('Origin', prodOrigin)
        .set('X-Forwarded-Host', 'evil.example.com')
        .set('X-Forwarded-Proto', 'http')
        .send({ ok: true })
        .expect(200)
      await request(app.getHttpServer())
        .post('/api/health/echo')
        .set('Host', prodHost)
        .set('Origin', 'https://evil.example.com')
        .set('X-Forwarded-Host', prodHost)
        .set('X-Forwarded-Proto', 'https')
        .send({})
        .expect(403)
    } finally {
      await asDev()
    }
  })

  it('accepts server-side requests without Origin and handles OPTIONS preflight', async () => {
    const noOrigin = await request(app.getHttpServer()).get('/api/health').expect(200)
    expect(noOrigin.headers['access-control-allow-origin']).toBeUndefined()

    const preflight = await request(app.getHttpServer())
      .options('/api/health/echo')
      .set('Host', 'localhost:5173')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,x-admin-client')
      .expect(204)
    expect(preflight.headers['access-control-allow-credentials']).toBe('true')
    expect(preflight.headers['access-control-allow-methods']).toContain('POST')
    expect(preflight.headers['access-control-allow-headers']).toContain('x-admin-client')
  })

  it('normalizes configured origins without changing the strict request check', () => {
    expect(normalizeOrigin('HTTPS://Allowed.Example.COM/')).toBe('https://allowed.example.com')
    expect(normalizeOrigin('https://allowed.example.com/path')).toBe(
      'https://allowed.example.com',
    )
    expect(normalizeOrigin('not a url')).toBe('')
  })
})

describe('P13.5-A admin refresh cookie attributes', () => {
  let app: INestApplication

  beforeAll(async () => {
    process.env.NODE_ENV = 'production'
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        {
          provide: AuthService,
          useValue: {
            login: jest.fn().mockResolvedValue({
              accessToken: 'access-token',
              refreshToken: 'refresh-token',
              admin: { id: '1', email: 'admin@example.com' },
            }),
            refresh: jest.fn(),
            logout: jest.fn(),
          },
        },
        {
          provide: LoginThrottleService,
          useValue: {
            assertAllowed: jest.fn().mockResolvedValue(undefined),
            record: jest.fn().mockResolvedValue(undefined),
          },
        },
        { provide: AuditService, useValue: { record: jest.fn().mockResolvedValue(undefined) } },
      ],
    }).compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('api')
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
    process.env.NODE_ENV = 'test'
  })

  it('sets HttpOnly Secure SameSite=Strict Path=/api/auth Max-Age=7d on login', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'admin@example.com', password: 'LongEnoughPassword123!' })
      .expect(200)

    const cookies = response.headers['set-cookie'] as unknown as string[]
    const refresh = cookies.find((value) => value.startsWith('vennus_admin_refresh='))
    expect(refresh).toBeDefined()
    expect(refresh).toContain('HttpOnly')
    expect(refresh).toContain('Secure')
    expect(refresh).toContain('SameSite=Strict')
    expect(refresh).toContain('Path=/api/auth')
    expect(refresh).toContain('Max-Age=604800')
    expect(JSON.stringify(response.body)).not.toContain('refresh-token')
  })
})
