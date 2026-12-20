/**
 * Admin password policy shared by the bootstrap script and the login DTO.
 * This module contains only constraints, never secret values.
 */
export const ADMIN_PASSWORD_MIN_LENGTH = 12
export const ADMIN_PASSWORD_MAX_LENGTH = 128

export function isAdminPasswordLengthValid(password: string): boolean {
  return (
    password.length >= ADMIN_PASSWORD_MIN_LENGTH &&
    password.length <= ADMIN_PASSWORD_MAX_LENGTH
  )
}

export function assertAdminPasswordLength(password: string): void {
  if (!isAdminPasswordLengthValid(password)) {
    throw new Error(
      `管理员密码长度必须为 ${ADMIN_PASSWORD_MIN_LENGTH}-${ADMIN_PASSWORD_MAX_LENGTH} 个字符。请用 --password 或 ADMIN_PASSWORD 配置。`,
    )
  }
}
