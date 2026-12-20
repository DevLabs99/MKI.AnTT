import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: { target: 'es2022' },
  server: {
    proxy:
      process.env.VITE_TEAM_CATALOGUE === '1' ? { '/api/catalogue': 'http://127.0.0.1:41918' } : undefined,
    fs: {
      deny: [
        '**/.catalogue/**',
        '.env*',
        '*.pem',
        '**/.git/**',
        '**/.tools/**',
        '**/.build/**',
        '**/*keypair*',
      ],
    },
  },
})
