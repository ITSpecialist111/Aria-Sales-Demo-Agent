import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import tailwind from '@tailwindcss/vite'
import { createBridge } from './server/bridge.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwind(), {
    name: 'aria-live-bridge',
    async configureServer(server) {
      const bridge = await createBridge()
      server.middlewares.use((request, response, next) => { void bridge(request, response, next) })
    },
  }],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
})
