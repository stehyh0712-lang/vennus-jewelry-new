import { z } from 'zod'

/**
 * 下单请求：只接收商品标识与数量，绝不接收客户端价格。
 * 所有金额由服务端从 ProductPrice 重新计算；运费由服务端策略决定，不接受客户端报价。
 */
export const createOrderSchema = z.object({
  currency: z.string().length(3).regex(/^[A-Z]{3}$/),
  email: z.string().email(),
  // 为兼容既有调用保留可选；消费者结算页始终要求填写姓名、电话与完整收货地址。
  fullName: z.string().trim().min(1).max(160).optional(),
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().min(3).max(40).optional(),
  shippingAddress: z
    .object({
      countryCode: z.string().trim().regex(/^[A-Z]{2}$/),
      province: z.string().trim().min(1).max(80),
      city: z.string().trim().min(1).max(80),
      postalCode: z.string().trim().min(1).max(32),
      addressLine1: z.string().trim().min(1).max(200),
      addressLine2: z.string().trim().max(200).optional(),
    })
    .optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        quantity: z.number().int().min(1).max(999),
      }),
    )
    .min(1)
    .max(100)
    .superRefine((items, ctx) => {
      const seen = new Set<string>()
      items.forEach((item, index) => {
        if (seen.has(item.productId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [index, 'productId'],
            message: 'Duplicate productId is not allowed; merge quantities before submitting',
          })
        }
        seen.add(item.productId)
      })
    }),
})

export type CreateOrderDto = z.infer<typeof createOrderSchema>
