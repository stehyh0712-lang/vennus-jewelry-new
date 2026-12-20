import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common'

/**
 * P13.5-A：本地文件系统上传保护。
 * - 开发环境：沿用现有行为；显式 LOCAL_UPLOADS_ENABLED=false 可关闭。
 * - 生产环境：默认禁止，且即使误把开关设为 true，只要没有可靠的持久化实现就继续拒绝。
 *   R2 相关变量目前只是 env.ts 中的预留项，没有任何对象存储客户端实现，不能视为已持久化。
 */
export function hasPersistentImageStorage(): boolean {
  return false
}

export function assertLocalUploadsAllowed(): void {
  if (process.env.NODE_ENV === 'production') {
    if (!hasPersistentImageStorage()) {
      throw new ServiceUnavailableException(
        'Local filesystem image upload is disabled in production: no persistent image storage is implemented',
      )
    }
    if (process.env.LOCAL_UPLOADS_ENABLED !== 'true') {
      throw new ForbiddenException('Local filesystem image upload is disabled by configuration')
    }
    return
  }

  if (process.env.LOCAL_UPLOADS_ENABLED === 'false') {
    throw new ForbiddenException('Local filesystem image upload is disabled by configuration')
  }
}
