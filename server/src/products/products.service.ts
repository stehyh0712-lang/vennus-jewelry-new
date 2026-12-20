import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { Prisma, ProductStatus } from '@prisma/client'
import { PrismaService } from '../common/prisma.service'
import { QueryProductsDto } from './dto/query-products.dto'

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  private ensureDb(): void {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Database is not configured or unavailable')
    }
  }

  async findAll(query: QueryProductsDto) {
    this.ensureDb()
    const { category, productType, search, sort, take, skip } = query

    const where: Prisma.ProductWhereInput = {
      // 公开查询只看在售商品，DRAFT / ARCHIVED 一律不外泄
      status: ProductStatus.ACTIVE,
      ...(category ? { category: { slug: category } } : {}),
      ...(productType ? { attributes: { path: ['productType'], equals: productType } } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { slug: { contains: search, mode: 'insensitive' } },
              { sku: { contains: search, mode: 'insensitive' } },
              { supplierCode: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    }

    const all = await this.prisma.product.findMany({
      where,
      include: {
        category: { select: { slug: true, name: true } },
        images: { orderBy: { sortOrder: 'asc' } },
        prices: true,
      },
      orderBy: { createdAt: 'asc' },
    })

    const priceOf = (p: (typeof all)[number]) => p.prices[0]?.amount ?? Number.MAX_SAFE_INTEGER
    const sorted = [...all]
    if (sort === 'name-asc') sorted.sort((a, b) => a.name.localeCompare(b.name))
    if (sort === 'name-desc') sorted.sort((a, b) => b.name.localeCompare(a.name))
    if (sort === 'price-asc') sorted.sort((a, b) => priceOf(a) - priceOf(b))
    if (sort === 'price-desc') sorted.sort((a, b) => priceOf(b) - priceOf(a))

    return sorted.slice(skip, skip + take)
  }

  async findBySlug(slug: string) {
    this.ensureDb()
    // 公开详情同样只允许 ACTIVE；DRAFT 返回 404，不在前台展示
    const product = await this.prisma.product.findFirst({
      where: { slug, status: ProductStatus.ACTIVE },
      include: {
        category: { select: { slug: true, name: true } },
        images: { orderBy: { sortOrder: 'asc' } },
        prices: true,
        inventory: true,
      },
    })
    if (!product) throw new NotFoundException('Product not found')
    return product
  }
}
