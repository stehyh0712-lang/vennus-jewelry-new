import { z } from 'zod'
import { ADMIN_PASSWORD_MAX_LENGTH, ADMIN_PASSWORD_MIN_LENGTH } from '../password-policy'

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(ADMIN_PASSWORD_MIN_LENGTH).max(ADMIN_PASSWORD_MAX_LENGTH),
})

export type LoginDto = z.infer<typeof loginSchema>
