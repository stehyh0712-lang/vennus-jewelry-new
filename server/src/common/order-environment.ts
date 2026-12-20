import { BadRequestException } from '@nestjs/common'

/**
 * 后台查询订单/客户时的环境口径。
 * 默认 LIVE：测试订单不进入正式销售、营收和客户统计。
 */
export type OrderEnvironmentFilter = 'LIVE' | 'TEST' | 'ALL'

const VALUES: OrderEnvironmentFilter[] = ['LIVE', 'TEST', 'ALL']

export function parseOrderEnvironment(
  value: string | undefined,
  fallback: OrderEnvironmentFilter = 'LIVE',
): OrderEnvironmentFilter {
  if (!value) return fallback
  const parsed = VALUES.find((item) => item === value)
  if (!parsed) throw new BadRequestException('Invalid environment')
  return parsed
}
