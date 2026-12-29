import { fileURLToPath, URL } from 'node:url'
import { launchHttp } from './scripts/launch-http.ts'
import { defineConfig } from 'vite'
import { pilotHttp } from './scripts/pilot-http.ts'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'mki-pilot-api',
      configureServer(s) {
        s.middlewares.use(pilotHttp)
        s.middlewares.use(launchHttp)
      },
      configurePreviewServer(s) {
        s.middlewares.use(pilotHttp)
        s.middlewares.use(launchHttp)
      },
    },
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: { target: 'es2022' },
  server: {
    // The optional Java team catalogue listens on 41918. The lab uses its own origin on 41919.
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
