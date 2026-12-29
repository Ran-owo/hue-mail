import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: 'src/renderer',
  plugins: [react()],
  logLevel: 'warn',
  build: { outDir: '../../dist/ui', emptyOutDir: true, target: 'chrome140', chunkSizeWarningLimit: 2000 },
})
