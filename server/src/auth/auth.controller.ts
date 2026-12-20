import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common'
import type { Request, Response } from 'express'
import { Public } from './decorators/public.decorator'
import { CurrentAdmin, AdminPayload } from './decorators/current-admin.decorator'
import { AuthService } from './auth.service'
import { LoginThrottleService } from './login-throttle.service'
import { AuditService } from '../audit/audit.service'
import { LoginDto, loginSchema } from './dto/login.dto'
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe'
import {
  ADMIN_CLIENT_HEADER,
  ADMIN_CLIENT_VALUE,
  REFRESH_COOKIE_NAME,
  parseCookieHeader,
  parseTtlMs,
  serializeCookie,
} from '../common/cookies'

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly throttle: LoginThrottleService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(loginSchema)) dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ip = this.clientIp(req)
    // 超限直接拒绝，不给攻击者继续尝试的机会
    await this.throttle.assertAllowed(ip)

    let result
    try {
      result = await this.auth.login(dto)
    } catch (error) {
      // 失败计数 + 审计留痕；错误信息不区分账号是否存在，避免枚举
      await this.throttle.record(ip, dto.email, false).catch(() => undefined)
      await this.audit
        .record({
          action: 'LOGIN_FAILED',
          resourceType: 'AdminUser',
          summary: `Failed login for ${dto.email}`,
          ip,
          metadata: { email: dto.email },
        })
        .catch(() => undefined)
      throw error
    }

    await this.throttle.record(ip, dto.email, true).catch(() => undefined)
    await this.audit
      .record({
        adminId: result.admin?.id,
        adminEmail: result.admin?.email,
        action: 'LOGIN',
        resourceType: 'AdminUser',
        resourceId: result.admin?.id,
        summary: `Admin login: ${result.admin?.email ?? dto.email}`,
        ip,
      })
      .catch(() => undefined)

    this.setRefreshCookie(res, result.refreshToken)
    // refreshToken 只通过 HttpOnly Cookie 返回，绝不进入 JSON 响应
    return { accessToken: result.accessToken, admin: result.admin }
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.assertAdminClient(req)
    const token = this.readRefreshCookie(req)
    const result = await this.auth.refresh(token)
    this.setRefreshCookie(res, result.refreshToken)
    return { accessToken: result.accessToken, admin: result.admin }
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.assertAdminClient(req)
    const token = this.readRefreshCookie(req)
    await this.auth.logout(token)
    res.setHeader(
      'Set-Cookie',
      serializeCookie(REFRESH_COOKIE_NAME, '', {
        path: '/api/auth',
        maxAge: 0,
      }),
    )
    return { ok: true }
  }

  @Get('me')
  me(@CurrentAdmin() admin: AdminPayload) {
    return this.auth.me(admin.sub)
  }

  private clientIp(req: Request): string {
    const forwarded = req.headers['x-forwarded-for']
    const raw = Array.isArray(forwarded)
      ? forwarded[0]
      : typeof forwarded === 'string'
        ? forwarded.split(',')[0]
        : req.ip || req.socket?.remoteAddress || 'unknown'
    return String(raw).trim().slice(0, 80)
  }

  private assertAdminClient(req: Request): void {
    const value = req.headers[ADMIN_CLIENT_HEADER]
    if (value !== ADMIN_CLIENT_VALUE) {
      throw new UnauthorizedException('Invalid admin client')
    }
  }

  private readRefreshCookie(req: Request): string {
    const cookies = parseCookieHeader(req.headers.cookie)
    const token = cookies[REFRESH_COOKIE_NAME]
    if (!token) throw new UnauthorizedException('Missing refresh token')
    return token
  }

  private setRefreshCookie(res: Response, token: string): void {
    res.setHeader(
      'Set-Cookie',
      serializeCookie(REFRESH_COOKIE_NAME, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/api/auth',
        maxAge: parseTtlMs(process.env.JWT_REFRESH_TTL ?? '7d') / 1000,
      }),
    )
  }
}
