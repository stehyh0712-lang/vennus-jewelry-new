import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../common/prisma.service'
import type { OrderEnvironmentFilter } from '../common/order-environment'

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  private ensureDb(): void {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Database is not configured or unavailable')
    }
  }

  /** P6.2：客户统计口径跟随订单环境，默认只统计有正式订单的客户。 */
  private orderWhere(environment: OrderEnvironmentFilter): Prisma.OrderWhereInput {
    return environment === 'ALL' ? {} : { environment: environment as 'LIVE' | 'TEST' }
  }

  async findByEmail(email: string) {
    this.ensureDb()
    return this.prisma.customer.findUnique({
      where: { email },
      include: { orders: true, addresses: true },
    })
  }

  async findAllAdmin(
    search: string,
    take: number,
    skip: number,
    environment: OrderEnvironmentFilter = 'LIVE',
  ) {
    this.ensureDb()
    const envWhere = this.orderWhere(environment)
    const where: Prisma.CustomerWhereInput = {
      ...(search
        ? {
            OR: [
              { email: { contains: search, mode: 'insensitive' } },
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
              { phone: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(environment === 'ALL' ? {} : { orders: { some: envWhere } }),
    }

    const include: Prisma.CustomerInclude = {
      addresses: true,
      _count: {
        select: {
          orders: environment === 'ALL' ? true : { where: envWhere },
        },
      },
      orders: {
        where: envWhere,
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: {
          id: true,
          orderNumber: true,
          totalAmount: true,
          currency: true,
          environment: true,
          paymentStatus: true,
          fulfillmentStatus: true,
          createdAt: true,
        },
      },
    }

    return this.prisma.customer.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take,
      skip,
      include,
    })
  }

  async findOneAdmin(id: string, environment: OrderEnvironmentFilter = 'LIVE') {
    this.ensureDb()
    const customer = await this.prisma.customer.findUnique({
      where: { id },
      include: {
        addresses: true,
        orders: {
          where: this.orderWhere(environment),
          orderBy: { createdAt: 'desc' },
          include: { items: true },
        },
      },
    })
    if (!customer) throw new NotFoundException('Customer not found')

    // 聚合统计：累计消费、订单数、最近购买时间。
    // 累计消费只统计非取消订单；口径跟随当前环境筛选。
    const statsOrders = await this.prisma.order.findMany({
      where: {
        customerId: id,
        ...this.orderWhere(environment),
        fulfillmentStatus: { not: 'CANCELLED' },
      },
      select: { totalAmount: true, createdAt: true },
    })
    const totalSpent = statsOrders.reduce((sum, order) => sum + order.totalAmount, 0)
    const lastPurchaseAt = statsOrders.length
      ? statsOrders.reduce((max, order) => (order.createdAt > max ? order.createdAt : max), statsOrders[0].createdAt)
      : null

    return {
      ...customer,
      stats: {
        totalSpent,
        orderCount: statsOrders.length,
        lastPurchaseAt,
      },
    }
  }

  /** 管理员编辑客户资料（仅联系信息与内部备注；不允许改邮箱，避免破坏订单归属）。 */
  async updateAdmin(
    id: string,
    data: { firstName?: string | null; lastName?: string | null; phone?: string | null; notes?: string | null },
  ) {
    this.ensureDb()
    const customer = await this.prisma.customer.findUnique({ where: { id }, select: { id: true } })
    if (!customer) throw new NotFoundException('Customer not found')
    return this.prisma.customer.update({
      where: { id },
      data: {
        ...(data.firstName !== undefined ? { firstName: data.firstName } : {}),
        ...(data.lastName !== undefined ? { lastName: data.lastName } : {}),
        ...(data.phone !== undefined ? { phone: data.phone } : {}),
        ...(data.notes !== undefined ? { notes: data.notes } : {}),
      },
    })
  }

  /** 客户导出 CSV：跟随环境筛选，含累计消费统计。 */
  async exportCsv(search: string, environment: OrderEnvironmentFilter = 'LIVE') {
    this.ensureDb()
    const envWhere = this.orderWhere(environment)
    const where: Prisma.CustomerWhereInput = {
      ...(search
        ? {
            OR: [
              { email: { contains: search, mode: 'insensitive' } },
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
              { phone: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(environment === 'ALL' ? {} : { orders: { some: envWhere } }),
    }
    const rows = await this.prisma.customer.findMany({
      where,
      take: 1000,
      orderBy: { createdAt: 'desc' },
      select: {
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        notes: true,
        createdAt: true,
        orders: {
          where: { ...envWhere, fulfillmentStatus: { not: 'CANCELLED' } },
          select: { totalAmount: true },
        },
      },
    })
    const escape = (value: unknown) => {
      const text = value === null || value === undefined ? '' : String(value)
      return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
    }
    const header = ['email', 'firstName', 'lastName', 'phone', 'orderCount', 'totalSpent', 'notes', 'createdAt']
    const lines = rows.map((customer) =>
      [
        customer.email,
        customer.firstName,
        customer.lastName,
        customer.phone,
        customer.orders.length,
        customer.orders.reduce((sum, order) => sum + order.totalAmount, 0),
        customer.notes,
        customer.createdAt.toISOString(),
      ]
        .map(escape)
        .join(','),
    )
    return [header.join(','), ...lines].join('\r\n')
  }
}
