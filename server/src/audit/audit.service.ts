import { Injectable, ServiceUnavailableException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../common/prisma.service'

export interface AuditEntry {
  adminId?: string | null
  adminEmail?: string | null
  action: string
  resourceType: string
  resourceId?: string | null
  summary: string
  metadata?: Record<string, unknown> | null
  ip?: string | null
}

/**
 * 管理员操作审计：只追加，不修改、不删除历史。
 * 所有敏感写操作（商品/价格/库存/订单/客户/分类）必须经过这里留痕。
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  private ensureDb(): void {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Database is not configured or unavailable')
    }
  }

  async record(entry: AuditEntry) {
    this.ensureDb()
    return this.prisma.adminAuditLog.create({
      data: {
        adminId: entry.adminId ?? null,
        adminEmail: entry.adminEmail ?? null,
        action: entry.action,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId ?? null,
        summary: entry.summary,
        ...(entry.metadata ? { metadata: entry.metadata as Prisma.InputJsonValue } : {}),
        ip: entry.ip ?? null,
      },
    })
  }

  async list(query: {
    action?: string
    resourceType?: string
    adminId?: string
    take: number
    skip: number
  }) {
    this.ensureDb()
    const where: Prisma.AdminAuditLogWhereInput = {
      ...(query.action ? { action: query.action } : {}),
      ...(query.resourceType ? { resourceType: query.resourceType } : {}),
      ...(query.adminId ? { adminId: query.adminId } : {}),
    }
    return this.prisma.adminAuditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: query.take,
      skip: query.skip,
      include: { admin: { select: { email: true, role: true } } },
    })
  }

  async count(query: { action?: string; resourceType?: string; adminId?: string }) {
    this.ensureDb()
    return this.prisma.adminAuditLog.count({
      where: {
        ...(query.action ? { action: query.action } : {}),
        ...(query.resourceType ? { resourceType: query.resourceType } : {}),
        ...(query.adminId ? { adminId: query.adminId } : {}),
      },
    })
  }
}
