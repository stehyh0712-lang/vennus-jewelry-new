import { Controller, Get, ServiceUnavailableException } from '@nestjs/common'
import { Public } from '../auth/decorators/public.decorator'
import { PrismaService } from '../common/prisma.service'

@Controller('categories')
export class CategoriesController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async findAll() {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Database is not configured or unavailable')
    }
    return this.prisma.category.findMany({
      orderBy: { sortOrder: 'asc' },
      include: { _count: { select: { products: true } } },
    })
  }
}
