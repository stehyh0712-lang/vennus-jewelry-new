import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

/**
 * P1 种子程序（占位）。
 *
 * 设计原则：
 * - 不创建默认弱密码管理员账号（安全要求）。
 * - 不伪造商品图片 URL / 价格 / 库存，避免污染真实数据。
 * - 真正的 103 款商品导入将在 P2 通过独立脚本从现有 products.js 解析后执行，
 *   届时会把 supplierCode / price / 图片路径映射为 Product / ProductPrice / ProductImage。
 *
 * 本 seed 仅确保 4 个基础分类存在（幂等 upsert），不含任何敏感数据。
 */
const CATEGORIES = [
  { name: 'Akoya', slug: 'akoya', sortOrder: 1 },
  { name: 'Tahitian', slug: 'tahitian', sortOrder: 2 },
  { name: 'Australian White', slug: 'aobai', sortOrder: 3 },
  { name: 'Freshwater', slug: 'freshwater', sortOrder: 4 },
]

function loadLocalEnv(): void {
  try {
    process.loadEnvFile('.env')
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw error
    }
  }
}

async function main() {
  loadLocalEnv()

  if (!process.env.DATABASE_URL) {
    // eslint-disable-next-line no-console
    console.warn('DATABASE_URL 未配置，跳过 seed。')
    return
  }
  for (const c of CATEGORIES) {
    await prisma.category.upsert({
      where: { slug: c.slug },
      update: { name: c.name, sortOrder: c.sortOrder },
      create: c,
    })
  }
  // eslint-disable-next-line no-console
  console.log('Seeded categories:', CATEGORIES.length)
}

void main()
  .catch((e) => {
    // eslint-disable-next-line no-console
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
