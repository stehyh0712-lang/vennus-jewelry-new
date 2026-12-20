import { Global, Module } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { JwtModule } from '@nestjs/jwt'
import type { StringValue } from 'ms'
import { PrismaService } from './prisma.service'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { RolesGuard } from './guards/roles.guard'

@Global()
@Module({
  imports: [
    JwtModule.register({
      secret: process.env.JWT_ACCESS_SECRET ?? 'unconfigured-access-secret',
      signOptions: { expiresIn: (process.env.JWT_ACCESS_TTL ?? '15m') as StringValue },
    }),
  ],
  providers: [
    PrismaService,
    // 全局 JWT + RBAC 守卫；公开路由用 @Public() 跳过鉴权
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [PrismaService, JwtModule],
})
export class CommonModule {}
