import { asset } from './asset'
import { loadCompiler } from './vendor/rattlec.js'
async function digest(data: string | ArrayBuffer) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('')
}
let compilerHash = ''
const engines = new Map<string, ReturnType<typeof loadCompiler>>()
async function build(version: string, name: string, source: string, lib: Record<string, string>) {
  if (!engines.has(version)) {
    const bytes = await fetch(
      asset('/engine/' + (version === '0.1.0' ? 'rattle_svm-0.1.0' : 'rattlec') + '.wasm'),
    )
    if (!bytes.ok) throw Error('Cannot read compiler')
    const raw = await bytes.arrayBuffer()
    compilerHash = await digest(raw)
    engines.set(version, loadCompiler(raw))
  }
  const engine = await engines.get(version)!
  const start = performance.now()
  const file = 'examples/' + name
  const inputs = { ...lib, [file]: source }
  const r = engine.compileFiles(file, inputs)
  if (!r.ok || !r.so) throw Error(r.error)
  const ms = performance.now() - start
  const sum = await crypto.subtle.digest('SHA-256', r.so)
  const hash = Array.from(new Uint8Array(sum), (n) => n.toString(16).padStart(2, '0')).join('')
  const files = Object.fromEntries(
    await Promise.all(
      Object.keys(inputs)
        .sort()
        .map(async (k) => [k, await digest(inputs[k])]),
    ),
  )
  const inputHash = await digest(JSON.stringify({ root: file, version, compilerHash, files }))
  return {
    so: r.so,
    asm: r.asm ?? '',
    ms,
    hash,
    count: r.instructions ?? 0,
    version,
    name,
    manifest: { root: file, compilerHash, files, inputHash },
  }
}
self.onmessage = async ({ data: q }) => {
  try {
    const result = await build(q.version, q.name, q.source, q.lib)
    self.postMessage({ result })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
