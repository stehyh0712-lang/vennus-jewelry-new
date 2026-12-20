import { createParamDecorator, ExecutionContext } from '@nestjs/common'
import type { AdminRole } from '@prisma/client'

export interface AdminPayload {
  sub: string
  email: string
  role: AdminRole
  /** AdminSession.jti：用于退出后立即失效 access token */
  sid: string
  iat?: number
  exp?: number
}

export const CurrentAdmin = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AdminPayload | undefined => {
    const request = ctx.switchToHttp().getRequest<{ admin?: AdminPayload }>()
    return request.admin
  },
)
