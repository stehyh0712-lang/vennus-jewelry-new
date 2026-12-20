import type { NestExpressApplication } from '@nestjs/platform-express'
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { NextFunction, Request, Response } from 'express'

/**
 * P13.3：由已有的 @nestjs/platform-express 提供 React 静态构建产物。
 * - express.static 先处理真实存在的静态文件（含正确 MIME）。
 * - SPA 回退仅针对无扩展名的 GET/HEAD 路由；/api 与带扩展名的缺失资源一律交给
 *   NestJS 自己的 404 handler，避免返回 index.html 伪装成功。
 */
export function configureSpa(app: NestExpressApplication): string | null {
  // 源码运行时 __dirname = server/src/common，编译后 = server/dist/common；
  // 两者向上一级三层都是仓库根目录，再拼 dist 即前端产物。
  const candidates = [
    path.resolve(__dirname, '../../../dist'),
    path.resolve(process.cwd(), '../dist'),
  ]
  const clientDist = candidates.find((dir) => existsSync(path.join(dir, 'index.html')))

  if (!clientDist) {
    // 本地仅启动后端时允许没有前端产物，不阻断 API 开发。
    // eslint-disable-next-line no-console
    console.warn(`[spa] frontend build not found at ${candidates[0]}; static hosting disabled`)
    return null
  }

  const indexHtml = path.join(clientDist, 'index.html')

  app.useStaticAssets(clientDist, { index: false })

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()

    const pathname = req.path
    if (pathname === '/api' || pathname.startsWith('/api/')) return next()
    // 缺失的静态资源（.js/.css/.svg/.webp 等）不得伪装成 HTML 页面。
    if (/\.[a-zA-Z0-9]+$/.test(pathname)) return next()

    res.sendFile(indexHtml)
  })

  return indexHtml
}
