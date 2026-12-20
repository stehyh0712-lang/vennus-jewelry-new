import { loginSchema } from './dto/login.dto'
import {
  ADMIN_PASSWORD_MAX_LENGTH,
  ADMIN_PASSWORD_MIN_LENGTH,
  assertAdminPasswordLength,
  isAdminPasswordLengthValid,
} from './password-policy'

describe('admin password policy', () => {
  it('requires at least 12 characters', () => {
    expect(ADMIN_PASSWORD_MIN_LENGTH).toBe(12)
    expect(isAdminPasswordLengthValid('A'.repeat(11))).toBe(false)
    expect(() => assertAdminPasswordLength('A'.repeat(11))).toThrow(/12/)
    expect(isAdminPasswordLengthValid('A'.repeat(12))).toBe(true)
    expect(() => assertAdminPasswordLength('A'.repeat(12))).not.toThrow()
  })

  it('rejects over-long passwords', () => {
    const tooLong = 'A'.repeat(ADMIN_PASSWORD_MAX_LENGTH + 1)
    expect(isAdminPasswordLengthValid(tooLong)).toBe(false)
    expect(() => assertAdminPasswordLength(tooLong)).toThrow()
  })

  it('does not accept an empty password or a common short password', () => {
    expect(isAdminPasswordLengthValid('')).toBe(false)
    expect(isAdminPasswordLengthValid('admin123')).toBe(false)
    expect(() => assertAdminPasswordLength('')).toThrow()
    expect(() => assertAdminPasswordLength('admin123')).toThrow()
  })

  it('applies the same minimum to the login DTO', () => {
    const email = 'admin@example.com'
    expect(loginSchema.safeParse({ email, password: 'A'.repeat(11) }).success).toBe(false)
    expect(loginSchema.safeParse({ email, password: 'A'.repeat(12) }).success).toBe(true)
  })
})
