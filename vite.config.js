import process from 'node:process'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// P13.3：同源部署默认使用根路径；GitHub Pages 项目站点通过 VITE_BASE_PATH 覆盖。
// 无论哪种取值，都归一化为以 / 开头、以 / 结尾的路径，兼容 Vite 的 base 约束。
const configuredBase = process.env.VITE_BASE_PATH || '/'
const base = configuredBase === '/' ? '/' : `/${configuredBase.replace(/^\/+|\/+$/g, '')}/`

// https://vite.dev/config/
export default defineConfig({
  base,
  plugins: [react()],
  server: {
    // 强制监听 IPv4 回环地址，避免 Node 把 localhost 解析成 ::1
    // 导致 VS Code 内置浏览器（走 127.0.0.1）出现 ERR_CONNECTION_REFUSED
    host: '127.0.0.1',
  },
})
