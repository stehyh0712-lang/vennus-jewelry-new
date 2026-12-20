import { rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// 仅清理 TypeScript incremental 构建缓存；两个文件都由 tsconfig.json 的
// "incremental": true 生成，可在下一次 build 时完整重建。
// 精确路径，不使用通配，不删除目录、源码、备份、上传文件或数据库文件。
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const exactCacheFiles = ['server/tsconfig.tsbuildinfo', 'server/dist/tsconfig.tsbuildinfo']

for (const relativePath of exactCacheFiles) {
  const target = path.join(repoRoot, relativePath)
  rmSync(target, { force: true })
  console.log(`[clean-build-cache] ${relativePath}`)
}
