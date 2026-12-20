import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { PrismaClient } from '@prisma/client'

/**
 * Prisma Client 生命周期封装。
 * DATABASE_URL 未配置时不主动 connect，健康检查据此报告 database: unavailable。
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private connected = false

  constructor() {
    super({
      log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
    })
  }

  async onModuleInit(): Promise<void> {
    if (!process.env.DATABASE_URL) return
    try {
      await this.$connect()
      this.connected = true
    } catch {
      this.connected = false
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.connected) await this.$disconnect()
  }

  get isConnected(): boolean {
    return this.connected
  }

  async ping(): Promise<boolean> {
    if (!this.connected) return false
    try {
      await this.$queryRaw`SELECT 1`
      return true
    } catch {
      return false
    }
  }
}
