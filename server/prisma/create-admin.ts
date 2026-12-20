import argon2 from 'argon2'
import { PrismaClient } from '@prisma/client'
import { assertAdminPasswordLength } from '../src/auth/password-policy'

/**
 * 本地管理员初始化命令。
 *
 * 用法（二选一，推荐把密码放在未被 Git 跟踪的 server/.env）：
 *   npm run admin:create
 *   npm run admin:create -- --email admin@example.com --password '<strong-password>' --role ADMIN
 *
 * 行为：按 email 幂等 upsert；已存在同名管理员时会更新密码哈希、角色与启用状态。
 * 密码只以 Argon2id 哈希落库，脚本永不打印明文密码。
 */

type CliArgs = {
  help: boolean
  email?: string
  password?: string
  role?: string
}

function parseArgs(argv: string[]): CliArgs {
  const value = (name: string): string | undefined => {
    const withEquals = argv.find((a) => a.startsWith(`--${name}=`))
    if (withEquals) return withEquals.slice(name.length + 3)
    const index = argv.indexOf(`--${name}`)
    if (index >= 0) return argv[index + 1]
    return undefined
  }

  return {
    help: argv.includes('--help') || argv.includes('-h'),
    email: value('email'),
    password: value('password'),
    role: value('role'),
  }
}

function loadLocalEnv(): void {
  try {
    process.loadEnvFile('.env')
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw error
    }
  }
}

async function hashPassword(plain: string): Promise<string> {
  // 参数必须与 AuthService.hashPassword 保持一致；这是唯一允许的密码写入方式。
  return argon2.hash(plain, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  })
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))

  if (args.help) {
    // eslint-disable-next-line no-console
    console.log(`Usage:
  npm run admin:create
  npm run admin:create -- --email admin@example.com --password '<strong-password>' --role ADMIN

Env fallback: ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_ROLE / DATABASE_URL
`)
    return
  }

  loadLocalEnv()

  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL 未配置。请先配置本地数据库连接串。')
  }

  const email = (args.email ?? process.env.ADMIN_EMAIL ?? '').trim().toLowerCase()
  const password = args.password ?? process.env.ADMIN_PASSWORD ?? ''
  const role = (args.role ?? process.env.ADMIN_ROLE ?? 'ADMIN').trim().toUpperCase()

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('管理员邮箱无效。请用 --email 或 ADMIN_EMAIL 配置。')
  }
  assertAdminPasswordLength(password)
  if (role !== 'ADMIN' && role !== 'STAFF') {
    throw new Error('ADMIN_ROLE 只能是 ADMIN 或 STAFF。')
  }

  const passwordHash = await hashPassword(password)
  const prisma = new PrismaClient()

  try {
    await prisma.$connect()
    const admin = await prisma.adminUser.upsert({
      where: { email },
      update: { passwordHash, role, isActive: true },
      create: { email, passwordHash, role, isActive: true },
      select: { id: true, email: true, role: true, isActive: true, updatedAt: true },
    })
    // eslint-disable-next-line no-console
    console.log('Admin user ready:', JSON.stringify(admin))
  } finally {
    await prisma.$disconnect()
  }
}

void main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(`管理员初始化失败: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
