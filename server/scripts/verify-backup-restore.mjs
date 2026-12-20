import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'

/**
 * P7 备份恢复检查：把 P7 前置备份恢复到一次性本地临时库，核对数据后删除临时库。
 * 绝不恢复或覆盖 vennus_dev / vennus_test / 生产库。
 */
const __dirname = fileURLToPath(new URL('.', import.meta.url))
const serverRoot = resolve(__dirname, '..')
const backupRelative = readFileSync(join(serverRoot, 'backups/LAST_P7_BACKUP_PATH.txt'), 'utf8').trim()
const backupPath = resolve(serverRoot, '..', backupRelative)
const source = new URL(process.env.DATABASE_URL)
const dbName = 'vennus_p7_restore_check'
const password = decodeURIComponent(source.password || '')
const user = decodeURIComponent(source.username || 'postgres')
const host = source.hostname
const port = source.port || '5432'
const binDir = process.env.PG_BIN_DIR
const env = { ...process.env, PGPASSWORD: password }

if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error('Refusing non-local restore check')
if (!backupRelative.includes('vennus_dev_before_p7')) throw new Error('Unexpected backup file')

const run = (cmd, args) => {
  const result = spawnSync(join(binDir, cmd), args, { env, encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`${cmd} failed: ${(result.stderr || result.error?.message || '').replace(password, '[redacted]')}`)
  }
  return result.stdout
}

run('dropdb', ['-h', host, '-p', port, '-U', user, '--if-exists', dbName])
run('createdb', ['-h', host, '-p', port, '-U', user, dbName])
try {
  run('pg_restore', ['-h', host, '-p', port, '-U', user, '-d', dbName, backupPath])
  const tempUrl = `${source.protocol}//${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${dbName}?schema=public`
  const prisma = new PrismaClient({ datasources: { db: { url: tempUrl } } })
  let counts
  try {
    counts = {
      products: await prisma.product.count(),
      prices: await prisma.productPrice.count(),
      images: await prisma.productImage.count(),
      inventory: await prisma.inventory.count(),
      customers: await prisma.customer.count(),
      orders: await prisma.order.count(),
      orderItems: await prisma.orderItem.count(),
      payments: await prisma.payment.count(),
      auditLogs: await prisma.adminAuditLog.count(),
    }
  } finally {
    await prisma.$disconnect()
  }
  const expected = { products: 78, prices: 76, images: 78, inventory: 78, customers: 2, orders: 2, orderItems: 2, payments: 0, auditLogs: 2 }
  const ok = Object.entries(expected).every(([key, value]) => counts[key] === value)
  console.log(JSON.stringify({ backup: backupRelative, restoredDatabase: dbName, counts, expected, ok }, null, 2))
  if (!ok) process.exitCode = 1
} finally {
  run('dropdb', ['-h', host, '-p', port, '-U', user, '--if-exists', dbName])
}
