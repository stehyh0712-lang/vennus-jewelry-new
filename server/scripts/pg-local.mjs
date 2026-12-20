import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * 本地 PostgreSQL 集群的启动 / 状态 / 停止封装。
 * 只调用 pg_ctl，不安装 PostgreSQL、不创建云资源、不删除数据目录。
 * 前置条件：用户本机已自行安装 PostgreSQL，并已初始化 PGDATA。
 */

try {
  process.loadEnvFile('.env')
} catch (error) {
  if (error?.code !== 'ENOENT') {
    console.error(`读取 .env 失败: ${error.message}`)
    process.exit(1)
  }
}

const command = process.argv[2]
const usage = `Usage:
  npm run db:local:start
  npm run db:local:status
  npm run db:local:stop

Required env in server/.env:
  PG_BIN_DIR   PostgreSQL bin directory
  PGDATA       initialized PostgreSQL data directory
  PGLOG        log file path (start only)
  PGPORT       database port (default 5432)
`

if (!['start', 'status', 'stop'].includes(command)) {
  console.error(usage)
  process.exit(command === 'help' ? 0 : 1)
}

const binDir = process.env.PG_BIN_DIR?.trim()
const dataDir = process.env.PGDATA?.trim()
const port = process.env.PGPORT?.trim() || '5432'

if (!binDir || !dataDir) {
  console.error('缺少 PG_BIN_DIR 或 PGDATA。请先在 server/.env 中配置。')
  process.exit(1)
}

const pgCtl = join(binDir, process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl')
if (!existsSync(pgCtl)) {
  console.error(`找不到 pg_ctl: ${pgCtl}`)
  process.exit(1)
}

if (!existsSync(dataDir)) {
  console.error(`PGDATA 不存在: ${dataDir}。请先自行初始化本地 PostgreSQL 数据目录。`)
  process.exit(1)
}

const args = ['-D', dataDir, '-w']

if (command === 'start') {
  const logFile = process.env.PGLOG?.trim()
  if (!logFile) {
    console.error('缺少 PGLOG。请先在 server/.env 中配置日志文件路径。')
    process.exit(1)
  }
  mkdirSync(dirname(logFile), { recursive: true })
  args.push('-l', logFile, '-o', `-p ${port}`)
} else if (command === 'stop') {
  args.push('-m', 'fast')
}

const result = spawnSync(pgCtl, args, { stdio: 'inherit', shell: false })
if (result.error) {
  console.error(`执行 pg_ctl 失败: ${result.error.message}`)
  process.exit(1)
}
process.exit(result.status ?? 1)
