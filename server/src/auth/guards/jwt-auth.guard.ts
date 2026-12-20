import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import { IS_PUBLIC_KEY } from '../decorators/public.decorator'
import { AdminPayload } from '../decorators/current-admin.decorator'
import { PrismaService } from '../../common/prisma.service'

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (isPublic) return true

    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>
      admin?: AdminPayload
    }>()
    const auth = request.headers.authorization
    if (!auth?.startsWith('Bearer ')) throw new UnauthorizedException('Missing bearer token')

    const token = auth.slice(7)
    try {
      const payload = await this.jwt.verifyAsync<AdminPayload>(token)
      if (!payload.sid) throw new Error('Missing session id')

      const session = await this.prisma.adminSession.findUnique({
        where: { jti: payload.sid },
        select: { revokedAt: true, expiresAt: true },
      })
      if (!session || session.revokedAt || session.expiresAt.getTime() < Date.now()) {
        throw new Error('Session is no longer active')
      }

      request.admin = payload
      return true
    } catch {
      throw new UnauthorizedException('Invalid or expired token')
    }
  }
}
