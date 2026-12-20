import { z } from 'zod'

/**
 * 消费者商品查询参数。
 * 注意：公开端点不开放 status 参数，服务层强制 ACTIVE，避免 DRAFT 商品外泄。
 */
export const queryProductsSchema = z.object({
  category: z.string().min(1).optional(),
  productType: z.string().min(1).optional(),
  search: z.string().optional(),
  sort: z
    .enum(['featured', 'name-asc', 'name-desc', 'price-asc', 'price-desc'])
    .default('featured'),
  take: z.coerce.number().int().min(1).max(100).default(100),
  skip: z.coerce.number().int().min(0).default(0),
})

export type QueryProductsDto = z.infer<typeof queryProductsSchema>
