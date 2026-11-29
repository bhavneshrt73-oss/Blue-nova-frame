import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const apiTarget = process.env.VITE_API_TARGET || 'http://backend:8000'

// Preview hosts are only appended when the sandbox preview flag is on; the
// sandbox id changes, so a wildcard on the sandbox domain is used.
const previewHosts = []
if (process.env.BASE44_PREVIEW_MODE === '1') {
  if (process.env.BASE44_SANDBOX_HOST_DOMAIN) previewHosts.push(`.${process.env.BASE44_SANDBOX_HOST_DOMAIN}`)
  if (process.env.BASE44_PUBLIC_HOST_SUFFIX) previewHosts.push(`3000-${process.env.BASE44_PUBLIC_HOST_SUFFIX}`)
}

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 3000,
    strictPort: true,
    allowedHosts: ['localhost', '127.0.0.1', ...previewHosts],
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true },
      '/media': { target: apiTarget, changeOrigin: true },
      '/exports': { target: apiTarget, changeOrigin: true },
    },
    watch: { usePolling: true, interval: 300 },
  },
})
