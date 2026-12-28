// Produce a locally openable edition for review. No network requests are
// needed to render the album or to run the compiler and examples.
import { build } from 'esbuild'
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const types = {
  '.so': 'application/octet-stream',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.ts': 'text/plain',
  '.txt': 'text/plain',
}
const urls = {}
for (const path of readdirSync('public', { recursive: true })) {
  if (!types[extname(path)]) continue
  urls['/' + path.replaceAll('\\', '/')] = [
    types[extname(path)],
    readFileSync('public/' + path).toString('base64'),
  ]
}
const options = {
  bundle: true,
  minify: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  charset: 'utf8',
  write: false,
  legalComments: 'inline',
  define: {
    'process.env.NODE_ENV': '"production"',
    'import.meta.env': '{}',
    'import.meta.url': '"file:///"',
  },
}
const worker = await build({ ...options, entryPoints: ['src/worker.ts'] })
const app = await build({
  ...options,
  entryPoints: ['src/main.tsx'],
  external: ['monaco-editor/*'],
  outdir: '.build/portable',
  loader: { '.woff2': 'dataurl', '.woff': 'dataurl' },
})
const js = app.outputFiles.find((f) => f.path.endsWith('.js')).text
const css = app.outputFiles.find((f) => f.path.endsWith('.css')).text
const context = `const MKI_OBJECT_URLS=Object.create(null)
const workerAssets={}
for (const [key,[type,b64]] of Object.entries(${JSON.stringify(urls)})) {
  if(key.endsWith(".wasm"))workerAssets[key]="data:application/wasm;base64,"+b64
  const bytes=Uint8Array.from(atob(b64),ch=>ch.charCodeAt(0))
  MKI_OBJECT_URLS[key]=URL.createObjectURL(new Blob([bytes],{type}))
}
const MKI_WORKER=URL.createObjectURL(new Blob([
  'const MKI_OBJECT_URLS='+JSON.stringify(workerAssets)+';\\n',
  ${JSON.stringify(worker.outputFiles[0].text)}],{type:'text/javascript'}))
`
const page = readFileSync('index.html', 'utf8')
  .replace('href="/disk.svg"', 'href="data:image/svg+xml;base64,' + urls['/disk.svg'][1] + '"')
  .replace('</head>', () => '<style>' + css + '</style></head>')
  .replace(
    '<script type="module" src="/src/main.tsx"></script>',
    () => '<script>' + (context + js).replace(/<\/script/gi, '<\\/script') + '</script>',
  )
mkdirSync('.build', { recursive: true })
writeFileSync('.build/MKI-AnTT.html', page)
console.log('Built .build/MKI-AnTT.html', Buffer.byteLength(page), 'bytes')
