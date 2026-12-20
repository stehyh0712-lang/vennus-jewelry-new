import { z } from 'zod'

export const createCheckoutSchema = z
  .object({
    token: z.string().min(20).max(200),
  })
  .strict()
export type CreateCheckoutDto = z.infer<typeof createCheckoutSchema>
