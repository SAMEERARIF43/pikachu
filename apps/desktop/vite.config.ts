import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port: 1420, strictPort: true },
  build: { target: 'safari16' },
  test: { testTimeout: 20000, environment: 'jsdom', setupFiles: ['./src/setup-tests.ts'] },
})
