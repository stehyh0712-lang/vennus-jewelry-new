import { Controller, Get, Param, Query } from '@nestjs/common'
import { Public } from '../auth/decorators/public.decorator'
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe'
import { ProductsService } from './products.service'
import { QueryProductsDto, queryProductsSchema } from './dto/query-products.dto'

@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Public()
  @Get()
  findAll(@Query(new ZodValidationPipe(queryProductsSchema)) query: QueryProductsDto) {
    return this.products.findAll(query)
  }

  @Public()
  @Get(':slug')
  findOne(@Param('slug') slug: string) {
    return this.products.findBySlug(slug)
  }
}
