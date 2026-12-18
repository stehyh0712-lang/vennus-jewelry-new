import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // GitHub Pages 项目站点路径；dev/preview 与构建产物保持一致
  base: '/vennus-jewelry-new/',
  plugins: [react()],
  server: {
    // 强制监听 IPv4 回环地址，避免 Node 把 localhost 解析成 ::1
    // 导致 VS Code 内置浏览器（走 127.0.0.1）出现 ERR_CONNECTION_REFUSED
    host: '127.0.0.1',
  },
})
