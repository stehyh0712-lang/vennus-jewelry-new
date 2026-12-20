import { createHash, randomUUID } from 'node:crypto'
import { Injectable, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import type { AdminRole } from '@prisma/client'
import type { StringValue } from 'ms'
import argon2 from 'argon2'
import { PrismaService } from '../common/prisma.service'
import { parseTtlMs } from '../common/cookies'
import { AdminPayload } from './decorators/current-admin.decorator'
import { LoginDto } from './dto/login.dto'

export type SessionTokens = {
  accessToken: string
  refreshToken: string
}

export type SafeSession = {
  accessToken: string
  admin: { id: string; email: string; role: AdminRole }
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async login(dto: LoginDto): Promise<SafeSession & { refreshToken: string }> {
    if (!this.prisma.isConnected) throw new UnauthorizedException('Authentication is unavailable')

    const admin = await this.prisma.adminUser.findUnique({ where: { email: dto.email } })
    // 不创建默认弱密码账号；账号不存在与密码错误使用同一响应，避免用户枚举
    if (!admin || !admin.isActive) throw new UnauthorizedException('Invalid credentials')

    const ok = await argon2.verify(admin.passwordHash, dto.password)
    if (!ok) throw new UnauthorizedException('Invalid credentials')

    const tokens = await this.createSession(admin.id, admin.email, admin.role)
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      admin: { id: admin.id, email: admin.email, role: admin.role },
    }
  }

  async refresh(refreshToken: string): Promise<SafeSession & { refreshToken: string }> {
    const payload = await this.verifyRefresh(refreshToken)
    const session = await this.prisma.adminSession.findUnique({
      where: { jti: payload.sid },
      include: { admin: true },
    })

    if (
      !session ||
      session.revokedAt ||
      session.expiresAt.getTime() < Date.now() ||
      session.refreshTokenHash !== this.hashToken(refreshToken) ||
      !session.admin.isActive
    ) {
      throw new UnauthorizedException('Invalid or expired refresh token')
    }

    const admin = session.admin
    const rotated = await this.signRefresh(admin.id, admin.email, admin.role, payload.sid)
    await this.prisma.adminSession.update({
      where: { jti: payload.sid },
      data: {
        refreshTokenHash: this.hashToken(rotated),
        expiresAt: new Date(Date.now() + this.refreshTtlMs()),
      },
    })

    const accessToken = await this.signAccess(admin.id, admin.email, admin.role, payload.sid)
    return {
      accessToken,
      refreshToken: rotated,
      admin: { id: admin.id, email: admin.email, role: admin.role },
    }
  }

  async logout(refreshToken: string): Promise<void> {
    let payload: AdminPayload
    try {
      payload = await this.verifyRefresh(refreshToken)
    } catch {
      // 即使 token 已失效，也按成功退出处理，避免泄露 token 状态
      return
    }
    await this.prisma.adminSession.updateMany({
      where: { jti: payload.sid, revokedAt: null },
      data: { revokedAt: new Date() },
    })
  }

  async me(adminId: string) {
    const admin = await this.prisma.adminUser.findUnique({
      where: { id: adminId },
      select: { id: true, email: true, role: true, isActive: true },
    })
    if (!admin || !admin.isActive) throw new UnauthorizedException('Invalid credentials')
    return { id: admin.id, email: admin.email, role: admin.role }
  }

  /** 供 seed/运维创建管理员时使用：唯一允许的密码写入路径 */
  async hashPassword(plain: string): Promise<string> {
    return argon2.hash(plain, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    })
  }

  private async createSession(
    adminId: string,
    email: string,
    role: AdminRole,
  ): Promise<SessionTokens> {
    const sid = randomUUID()
    const refreshToken = await this.signRefresh(adminId, email, role, sid)
    await this.prisma.adminSession.create({
      data: {
        adminId,
        jti: sid,
        refreshTokenHash: this.hashToken(refreshToken),
        expiresAt: new Date(Date.now() + this.refreshTtlMs()),
      },
    })

    const accessToken = await this.signAccess(adminId, email, role, sid)
    return { accessToken, refreshToken }
  }

  private async signAccess(
    adminId: string,
    email: string,
    role: AdminRole,
    sid: string,
  ): Promise<string> {
    const payload: AdminPayload = { sub: adminId, email, role, sid }
    return this.jwt.signAsync(payload)
  }

  private async signRefresh(
    adminId: string,
    email: string,
    role: AdminRole,
    sid: string,
  ): Promise<string> {
    const payload: AdminPayload = { sub: adminId, email, role, sid }
    const ttl = (process.env.JWT_REFRESH_TTL ?? '7d') as StringValue
    return this.jwt.signAsync(payload, {
      secret: process.env.JWT_REFRESH_SECRET,
      expiresIn: ttl,
    })
  }

  private async verifyRefresh(token: string): Promise<AdminPayload> {
    return this.jwt.verifyAsync<AdminPayload>(token, {
      secret: process.env.JWT_REFRESH_SECRET,
    })
  }

  private refreshTtlMs(): number {
    return parseTtlMs(process.env.JWT_REFRESH_TTL ?? '7d')
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex')
  }
}
