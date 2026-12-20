import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * P7 development database backup helper.
 * Refuses production/ambiguous targets and never prints credentials.
 * Usage: node --env-file=.env scripts/backup-db.mjs [--label p7]
 */
const __dirname = fileURLToPath(new URL('.', import.meta.url))
const serverRoot = resolve(__dirname, '..')
const labelArg = process.argv.indexOf('--label')
const label = labelArg >= 0 ? process.argv[labelArg + 1] : 'manual'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL is not configured')

const parsed = new URL(databaseUrl)
const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ''))
if (!/^(vennus_dev|vennus_test)$/.test(dbName)) {
  throw new Error(`Refusing to back up unexpected database: ${dbName}`)
}
if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname)) {
  throw new Error('Refusing to back up a non-local database')
}

const password = decodeURIComponent(parsed.password || '')
const binDir = process.env.PG_BIN_DIR || ''
const pgDump = join(binDir, 'pg_dump.exe')
const pgRestore = join(binDir, 'pg_restore.exe')
const backupsDir = join(serverRoot, 'backups')
mkdirSync(backupsDir, { recursive: true })

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
const fileName = `vennus_${dbName === 'vennus_test' ? 'test' : 'dev'}_before_${label}_${stamp}.dump`
const filePath = join(backupsDir, fileName)
const childEnv = { ...process.env, PGPASSWORD: password }

const dump = spawnSync(
  pgDump,
  [
    '-h', parsed.hostname,
    '-p', parsed.port || '5432',
    '-U', decodeURIComponent(parsed.username || 'postgres'),
    '-d', dbName,
    '-Fc',
    '-f', filePath,
  ],
  { env: childEnv, encoding: 'utf8' },
)
if (dump.status !== 0) {
  throw new Error(`pg_dump failed: ${(dump.stderr || dump.error?.message || '').replace(password, '[redacted]')}`)
}

const list = spawnSync(pgRestore, ['-l', filePath], { encoding: 'utf8' })
if (list.status !== 0) {
  throw new Error(`pg_restore -l failed: ${(list.stderr || list.error?.message || '').replace(password, '[redacted]')}`)
}

const bytes = readFileSync(filePath)
const result = {
  database: dbName,
  path: `server/backups/${fileName}`,
  absolutePath: filePath,
  sizeBytes: statSync(filePath).size,
  sha256: createHash('sha256').update(bytes).digest('hex'),
  restoreListLines: list.stdout.split('\n').filter((line) => line.trim()).length,
}
writeFileSync(join(backupsDir, `LAST_${label.toUpperCase()}_BACKUP_PATH.txt`), `${result.path}\n`)
console.log(JSON.stringify({ ...result, absolutePath: undefined }, null, 2))
