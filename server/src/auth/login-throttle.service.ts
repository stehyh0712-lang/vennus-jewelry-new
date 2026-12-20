import { HttpException, HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common'
import { PrismaService } from '../common/prisma.service'

/** 登录失败限制：基于 IP 的滑动窗口计数，防止暴力破解。 */
const WINDOW_MS = 15 * 60 * 1000
const MAX_FAILURES = 8

@Injectable()
export class LoginThrottleService {
  constructor(private readonly prisma: PrismaService) {}

  private ensureDb(): void {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Database is not configured or unavailable')
    }
  }

  /** 检查该 IP 在窗口内失败次数是否超过阈值。 */
  async assertAllowed(ip: string): Promise<void> {
    this.ensureDb()
    const since = new Date(Date.now() - WINDOW_MS)
    const failures = await this.prisma.loginAttempt.count({
      where: { ip, succeeded: false, createdAt: { gte: since } },
    })
    if (failures >= MAX_FAILURES) {
      throw new HttpException(
        'Too many failed login attempts. Please wait before trying again.',
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }
  }

  async record(ip: string, email: string, succeeded: boolean): Promise<void> {
    this.ensureDb()
    await this.prisma.loginAttempt.create({
      data: { ip, email: email.toLowerCase(), succeeded },
    })
    if (succeeded) {
      const since = new Date(Date.now() - WINDOW_MS)
      await this.prisma.loginAttempt.deleteMany({ where: { ip, createdAt: { lt: since } } })
    }
  }
}
