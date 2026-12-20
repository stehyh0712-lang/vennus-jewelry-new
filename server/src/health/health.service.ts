import { Injectable } from '@nestjs/common'
import { PrismaService } from '../common/prisma.service'

const APP_VERSION = '0.1.0'

@Injectable()
export class HealthService {
  constructor(private readonly prisma: PrismaService) {}

  async check() {
    const hasDbUrl = Boolean(process.env.DATABASE_URL)
    const dbUp = await this.prisma.ping()
    return {
      status: dbUp ? 'ok' : 'degraded',
      version: APP_VERSION,
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      database: {
        configured: hasDbUrl,
        connected: dbUp,
        status: dbUp ? 'up' : hasDbUrl ? 'unreachable' : 'unavailable',
      },
    }
  }
}
